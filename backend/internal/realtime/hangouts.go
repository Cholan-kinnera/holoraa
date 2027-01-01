package realtime

import (
	"context"
	"encoding/json"
	"fmt"
	"slices"
	"time"

	"github.com/Cholan-kinnera/holoraa/backend/internal/store/dbstore"
)

// Drop-in hangouts in groups (ADR 0017). Every pair connects directly through
// the relay; the server keeps who is inside and passes on the signed SDP
// without reading it. Rooms share callMu with calls.

const (
	maxHangoutPeople         = 4
	defaultHangoutTick       = 5 * time.Second
	defaultHangoutGBPerMonth = 400
	kbitsPerGB               = 8_000_000
	hangoutShare             = 10 // one person may use a tenth of the month
	hangoutFramesPerMinute   = 60 // joins, offers and answers: each costs queries
	maxHangoutMissed         = 8
)

// hangoutKbps is the most one stream may take with n people inside. The client
// caps what it sends to match, and the server counts as if it always did.
var hangoutKbps = [maxHangoutPeople + 1]int64{2: 2600, 3: 1600, 4: 1100}

type hangoutPerson struct {
	userID, joinID string
	client         *Client
	joinedAt       time.Time
	drop           *time.Timer // set while their connection is gone
	issued         int
	turnUsers      []string
	unsaved        int64          // traffic the database has not taken yet
	missed         []missedSignal // sent while their connection was gone
}

type missedSignal struct {
	fromUserID, fromJoinID, pair string
	frame                        []byte
}

type hangout struct {
	id      string           // the group
	people  []*hangoutPerson // in the order they joined: later ones send offers
	signals map[string]int   // newer+older joinID: 1 offered, 2 answered
	counted time.Time        // traffic is counted up to here
	shown   string           // what members were last told
}

type hangoutSignal struct {
	ConversationID string `json:"conversationId"`
	Kind           string `json:"kind"`
	JoinID         string `json:"joinId"`
	ToUserID       string `json:"toUserId,omitempty"`   // from the client
	FromUserID     string `json:"fromUserId,omitempty"` // from the server
	FromJoinID     string `json:"fromJoinId,omitempty"` // from the server
	Data           string `json:"data,omitempty"`
	Reason         string `json:"reason,omitempty"`
}

type hangoutInside struct {
	UserID string `json:"userId"`
	JoinID string `json:"joinId"`
}

type pairSet map[[2]string]bool

func (s pairSet) has(a, b string) bool { return s[[2]string{a, b}] || s[[2]string{b, a}] }

func (r *hangout) find(userID string) (int, *hangoutPerson) {
	for i, p := range r.people {
		if p.userID == userID {
			return i, p
		}
	}
	return -1, nil
}

func (h *Hub) handleHangoutSignal(ctx context.Context, c *Client, raw json.RawMessage) {
	var p hangoutSignal
	bad := json.Unmarshal(raw, &p) != nil || !canonicalID(p.ConversationID) || !canonicalID(p.JoinID)
	switch p.Kind {
	case "join", "leave":
	case "offer", "answer":
		bad = bad || !canonicalID(p.ToUserID) || p.Data == "" || len(p.Data) > maxCallDataBytes
	default:
		bad = true
	}
	if bad {
		h.sendErrorFrame(c, "BAD_REQUEST", "Invalid hangout payload.", "")
		return
	}

	h.callMu.Lock()
	defer h.callMu.Unlock()
	if h.callsClosed {
		return
	}
	if p.Kind != "leave" && !h.hangoutLimiter.Allow(c.userID) {
		c.enqueue(hangoutEnd(p.ConversationID, p.JoinID, "limit"))
		return
	}
	ctx, cancel := context.WithTimeout(ctx, callDBTimeout)
	defer cancel()
	if p.Kind == "join" {
		h.joinLocked(ctx, c, p.ConversationID, p.JoinID)
		return
	}
	room := h.hangouts[p.ConversationID]
	if room == nil {
		return
	}
	i, me := room.find(c.userID)
	if me == nil || me.joinID != p.JoinID || me.client != c {
		return
	}
	if p.Kind == "leave" {
		h.removeLocked(ctx, room, me, "")
		h.syncHangoutLocked(ctx, room)
		return
	}
	j, peer := room.find(p.ToUserID)
	if peer == nil || i == j {
		return
	}
	var pair string
	var want int
	switch {
	case p.Kind == "offer" && i > j:
		pair, want = me.joinID+peer.joinID, 0
	case p.Kind == "answer" && i < j:
		pair, want = peer.joinID+me.joinID, 1
	default:
		return
	}
	if room.signals[pair] != want {
		return
	}
	// Fresh, so a removal or block just made already counts.
	members, blocks, err := h.hangoutAudience(ctx, room.id)
	if err != nil {
		h.callError(ctx, err)
		return
	}
	if !slices.Contains(members, me.userID) || !slices.Contains(members, peer.userID) || blocks.has(me.userID, peer.userID) {
		return
	}
	room.signals[pair] = want + 1
	frame := eventFrame("hangout.signal", hangoutSignal{
		ConversationID: room.id, Kind: p.Kind, JoinID: peer.joinID, FromUserID: me.userID, FromJoinID: me.joinID, Data: p.Data,
	})
	// 2: kept for a reconnect, or the pair could never finish.
	if peer.drop != nil && len(peer.missed) < maxHangoutMissed {
		peer.missed = append(peer.missed, missedSignal{me.userID, me.joinID, pair, frame})
		return
	}
	peer.client.enqueue(frame)
}

// joinLocked puts c in the group's hangout, or tells it why not. Joining again
// with the same joinID after a reconnect only moves the place to c.
func (h *Hub) joinLocked(ctx context.Context, c *Client, groupID, joinID string) {
	refuse := func(reason string) {
		c.enqueue(hangoutEnd(groupID, joinID, reason))
	}
	room := h.hangouts[groupID]
	var old *hangoutPerson
	if room != nil {
		_, old = room.find(c.userID)
	}
	if old != nil && old.joinID == joinID {
		if old.drop != nil {
			old.drop.Stop()
			old.drop = nil
		}
		old.client = c
		if members, blocks, err := h.hangoutAudience(ctx, groupID); err != nil {
			h.callError(ctx, err)
		} else if slices.Contains(members, c.userID) {
			c.enqueue(hangoutFrame(groupID, room.view(c.userID, blocks)))
			// Checked again: since it was sent, the sender may have left, or a
			// block may have come between them.
			for _, m := range old.missed {
				_, from := room.find(m.fromUserID)
				if from != nil && from.joinID == m.fromJoinID && room.signals[m.pair] != 0 &&
					slices.Contains(members, m.fromUserID) && !blocks.has(c.userID, m.fromUserID) {
					c.enqueue(m.frame)
				}
			}
			old.missed = nil
		}
		return
	}
	// Shared with call invites: both take a person's attention and a relay.
	if !h.inviteLimiter.Allow(c.userID) {
		refuse("limit")
		return
	}
	if !h.cfg.CallsEnabled {
		refuse("unavailable")
		return
	}
	members, _, err := h.hangoutAudience(ctx, groupID)
	if err != nil {
		h.callError(ctx, err)
	}
	if err != nil || !slices.Contains(members, c.userID) {
		refuse("unavailable")
		return
	}
	if h.inLiveCallLocked(c.userID) || h.inOtherHangoutLocked(c.userID, groupID) {
		refuse("busy")
		return
	}
	used, err := h.queries.HangoutUsageThisMonth(ctx, c.userID)
	if err != nil {
		h.callError(ctx, err)
		refuse("unavailable")
		return
	}
	if total, mine := h.hangoutCaps(); used.Total >= total || used.Mine >= mine {
		refuse("limit")
		return
	}
	if room == nil {
		room = &hangout{id: groupID, signals: map[string]int{}, counted: time.Now()}
		h.hangouts[groupID] = room
	}
	if h.joinIDTakenLocked(joinID, c.userID) { // members see each other's
		refuse("unavailable")
		return
	}
	if old != nil { // their other device, or a reloaded page
		h.removeLocked(ctx, room, old, "elsewhere")
	}
	if len(room.people) >= maxHangoutPeople {
		refuse("full")
		return
	}
	h.countHangoutLocked(ctx, room)
	room.people = append(room.people, &hangoutPerson{userID: c.userID, joinID: joinID, client: c, joinedAt: time.Now()})
	h.syncHangoutLocked(ctx, room)
}

func hangoutEnd(groupID, joinID, reason string) []byte {
	return eventFrame("hangout.signal", hangoutSignal{ConversationID: groupID, Kind: "end", JoinID: joinID, Reason: reason})
}

func (h *Hub) hangoutCaps() (total, perPerson int64) {
	total = int64(h.cfg.HangoutGBPerMonth) * kbitsPerGB
	return total, total / hangoutShare
}

func (h *Hub) inLiveCallLocked(userID string) bool {
	for _, call := range h.calls {
		if call.peerOf(userID) != "" {
			return true
		}
	}
	return false
}

func (h *Hub) joinIDTakenLocked(joinID, userID string) bool {
	for _, room := range h.hangouts {
		for _, p := range room.people {
			if p.joinID == joinID && p.userID != userID {
				return true
			}
		}
	}
	return false
}

// inOtherHangoutLocked reports whether userID is in a hangout other than except.
func (h *Hub) inOtherHangoutLocked(userID, except string) bool {
	for id, room := range h.hangouts {
		if _, p := room.find(userID); p != nil && id != except {
			return true
		}
	}
	return false
}

func (h *Hub) hangoutAudience(ctx context.Context, groupID string) ([]string, pairSet, error) {
	members, err := h.queries.ListHangoutMembers(ctx, groupID)
	if err != nil {
		return nil, nil, fmt.Errorf("list hangout members: %w", err)
	}
	rows, err := h.queries.ListHangoutBlocks(ctx, groupID)
	if err != nil {
		return nil, nil, fmt.Errorf("list hangout blocks: %w", err)
	}
	blocks := pairSet{}
	for _, b := range rows {
		blocks[[2]string{b.BlockerID, b.BlockedID}] = true
	}
	return members, blocks, nil
}

// countHangoutLocked adds what each person has received since the last count.
// It runs before anyone joins or leaves, and on every tick. Someone alone who
// still holds relay credentials counts as if one other person were there, or
// they could use the relay for free.
func (h *Hub) countHangoutLocked(ctx context.Context, room *hangout) {
	now := time.Now()
	ms := now.Sub(room.counted).Milliseconds()
	room.counted = now
	n := len(room.people)
	for _, p := range room.people {
		size := n
		if n == 1 && p.issued > 0 {
			size = 2
		}
		if size >= 2 {
			p.unsaved += int64(size-1) * hangoutKbps[size] * ms / 1000
		}
		if p.unsaved == 0 {
			continue
		}
		if err := h.queries.AddHangoutUsage(ctx, dbstore.AddHangoutUsageParams{UserID: p.userID, Kbits: p.unsaved}); err != nil {
			h.callError(ctx, err) // tried again at the next count
			continue
		}
		p.unsaved = 0
	}
}

// removeLocked takes p out, telling their connection why unless reason is "".
// The caller then syncs the room.
func (h *Hub) removeLocked(ctx context.Context, room *hangout, p *hangoutPerson, reason string) {
	i := slices.Index(room.people, p)
	if i < 0 {
		return
	}
	h.countHangoutLocked(ctx, room)
	room.people = slices.Delete(room.people, i, i+1)
	if p.drop != nil {
		p.drop.Stop()
	}
	for _, other := range room.people {
		delete(room.signals, p.joinID+other.joinID)
		delete(room.signals, other.joinID+p.joinID)
	}
	if reason != "" {
		p.client.enqueue(hangoutEnd(room.id, p.joinID, reason))
	}
	for _, username := range p.turnUsers {
		h.wg.Add(1) // under callMu with calls open, so Close is not yet waiting
		go func() {
			defer h.wg.Done()
			h.revokeTurn(username)
		}()
	}
}

// view is who viewer sees inside: nobody across a block, as with messages.
func (r *hangout) view(viewer string, blocks pairSet) []hangoutInside {
	inside := []hangoutInside{}
	for _, p := range r.people {
		if !blocks.has(viewer, p.userID) {
			inside = append(inside, hangoutInside{UserID: p.userID, JoinID: p.joinID})
		}
	}
	return inside
}

func hangoutFrame(groupID string, inside []hangoutInside) []byte {
	return eventFrame("hangout.updated", struct {
		ConversationID string          `json:"conversationId"`
		People         []hangoutInside `json:"people"`
	}{groupID, inside})
}

// syncHangoutLocked drops whoever is no longer in the group and, if anything
// changed, tells every member who is inside. An empty room is forgotten.
func (h *Hub) syncHangoutLocked(ctx context.Context, room *hangout) {
	members, blocks, err := h.hangoutAudience(ctx, room.id)
	if err != nil {
		h.callError(ctx, err)
		return // the next tick tries again
	}
	for _, p := range slices.Clone(room.people) {
		if !slices.Contains(members, p.userID) {
			h.removeLocked(ctx, room, p, "unavailable")
		}
	}
	// A pair that a block split starts over if it is ever lifted.
	for _, a := range room.people {
		for _, b := range room.people {
			if blocks.has(a.userID, b.userID) {
				delete(room.signals, a.joinID+b.joinID)
			}
		}
	}
	state := fmt.Sprint(members, room.view("", nil), blocks)
	if state != room.shown {
		room.shown = state
		for _, member := range members {
			h.enqueueToUser(member, hangoutFrame(room.id, room.view(member, blocks)))
		}
	}
	if len(room.people) == 0 {
		delete(h.hangouts, room.id)
	}
}

// syncHangouts runs after a block, so it takes effect at once.
func (h *Hub) syncHangouts() {
	h.callMu.Lock()
	defer h.callMu.Unlock()
	if h.callsClosed {
		return
	}
	ctx, cancel := context.WithTimeout(context.Background(), callDBTimeout)
	defer cancel()
	for _, room := range h.hangouts {
		h.syncHangoutLocked(ctx, room)
	}
}

// tickHangouts counts traffic, enforces the caps and the longest stay, and
// notices group changes.
func (h *Hub) tickHangouts() {
	h.callMu.Lock()
	defer h.callMu.Unlock()
	if h.callsClosed {
		return
	}
	for _, room := range h.hangouts {
		ctx, cancel := context.WithTimeout(h.ctx, callDBTimeout)
		h.countHangoutLocked(ctx, room)
		for _, p := range slices.Clone(room.people) {
			// Their relay credentials do not outlive this; they may join again.
			if time.Since(p.joinedAt) >= h.cfg.CallMaxDuration {
				h.removeLocked(ctx, room, p, "hangup")
				continue
			}
			used, err := h.queries.HangoutUsageThisMonth(ctx, p.userID)
			if err != nil {
				h.callError(ctx, err)
				continue
			}
			if total, mine := h.hangoutCaps(); used.Total >= total || used.Mine >= mine {
				h.removeLocked(ctx, room, p, "limit")
			}
		}
		h.syncHangoutLocked(ctx, room)
		cancel()
	}
}

func (h *Hub) hangoutLoop() {
	ticker := time.NewTicker(h.cfg.HangoutTick)
	defer ticker.Stop()
	for {
		select {
		case <-h.ctx.Done():
			return
		case <-ticker.C:
			h.tickHangouts()
		}
	}
}

// hangoutClientGone keeps a place for a while after its connection closes.
func (h *Hub) hangoutClientGone(c *Client) {
	h.callMu.Lock()
	defer h.callMu.Unlock()
	if h.callsClosed {
		return
	}
	for _, room := range h.hangouts {
		_, p := room.find(c.userID)
		if p == nil || p.client != c {
			continue
		}
		var timer *time.Timer
		timer = time.AfterFunc(h.cfg.CallReconnectGrace, func() {
			h.callMu.Lock()
			defer h.callMu.Unlock()
			// timer is read under the lock its assignment was made under.
			if h.callsClosed || h.hangouts[room.id] != room || p.drop != timer {
				return
			}
			ctx, cancel := context.WithTimeout(context.Background(), callDBTimeout)
			defer cancel()
			h.removeLocked(ctx, room, p, "")
			h.syncHangoutLocked(ctx, room)
		})
		p.drop = timer
	}
}

// hangoutUserBack tells a new connection about the hangouts in its groups.
func (h *Hub) hangoutUserBack(c *Client) {
	h.callMu.Lock()
	defer h.callMu.Unlock()
	ctx, cancel := context.WithTimeout(context.Background(), callDBTimeout)
	defer cancel()
	for _, room := range h.hangouts {
		members, blocks, err := h.hangoutAudience(ctx, room.id)
		if err != nil {
			h.callError(ctx, err)
			continue
		}
		if slices.Contains(members, c.userID) {
			c.enqueue(hangoutFrame(room.id, room.view(c.userID, blocks)))
		}
	}
}

// closeHangoutsLocked counts the last traffic and revokes relay credentials.
func (h *Hub) closeHangoutsLocked() {
	for id, room := range h.hangouts {
		ctx, cancel := context.WithTimeout(context.Background(), callDBTimeout)
		for _, p := range slices.Clone(room.people) {
			h.removeLocked(ctx, room, p, "hangup")
		}
		cancel()
		delete(h.hangouts, id)
	}
}
