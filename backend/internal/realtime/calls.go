package realtime

import (
	"context"
	"encoding/json"
	"errors"
	"log/slog"
	"slices"
	"strconv"
	"strings"
	"time"

	"github.com/Cholan-kinnera/holoraa/backend/internal/messaging"
	"github.com/Cholan-kinnera/holoraa/backend/internal/store/dbstore"
	"github.com/Cholan-kinnera/holoraa/backend/internal/turn"
)

// Voice calls (ADR 0014). The server keeps who is calling whom and relays the
// signed SDP without reading it.

const (
	defaultCallMinutesPerMonth = 10000
	defaultCallRingTimeout     = 45 * time.Second
	defaultCallMaxDuration     = 60 * time.Minute
	defaultCallReconnectGrace  = 30 * time.Second
	defaultCallSetupTimeout    = 45 * time.Second // accepted, but no answer yet
	defaultCallMinutesPerUser  = 1000             // per caller per month
	callInvitesPerMinute       = 10
	maxCallDataBytes           = 24000
	maxICEPerCallUser          = 2
	callDBTimeout              = 2 * time.Second
	callConnectWindow          = 35 * time.Second // clients give up connecting after 30
	turnRevokeTimeout          = 5 * time.Second
)

var (
	// ErrNoCall means the user is not in a live, accepted call with that ID.
	ErrNoCall = errors.New("no such call")
	// ErrICELimit means the user already has all the credentials one call allows.
	ErrICELimit = errors.New("too many credential requests for this call")
	// ErrRelayUnavailable means no relay credentials can be had.
	ErrRelayUnavailable = errors.New("call relay unavailable")
)

type liveCall struct {
	id, conversationID, caller, callee string
	accepted, offered, answered        bool
	answeredAt                         time.Time
	noMic                              bool                   // the callee tried to accept and couldn't
	timer                              *time.Timer            // ringing, then maximum duration
	drop                               map[string]*time.Timer // participants with no connection
	issued                             map[string]*int
	turnUsers                          []string
}

func (c *liveCall) peerOf(userID string) string {
	switch userID {
	case c.caller:
		return c.callee
	case c.callee:
		return c.caller
	}
	return ""
}

// outcome is how the call went, for its line in the chat.
func (c *liveCall) outcome(reason, by string) string {
	lasted := time.Since(c.answeredAt)
	switch {
	case c.noMic:
		return "failed"
	case !c.accepted && by == c.callee:
		return "declined"
	case !c.accepted:
		return "missed"
	// ponytail: the server never sees the audio connect, so an early failure
	// counts as never connected; have clients report it if that misleads.
	case !c.answered, reason == "failed" && lasted < callConnectWindow:
		return "failed"
	}
	return strconv.Itoa(int(lasted.Seconds()))
}

// stage is how far the call got, for the log.
func (c *liveCall) stage() string {
	switch {
	case c.answered:
		return "answered"
	case c.offered:
		return "offered"
	case c.accepted:
		return "accepted"
	}
	return "ringing"
}

type callSignal struct {
	ConversationID string `json:"conversationId"`
	CallID         string `json:"callId"`
	Kind           string `json:"kind"`
	FromUserID     string `json:"fromUserId"`
	Data           string `json:"data,omitempty"`
	Reason         string `json:"reason,omitempty"`
}

func (c *liveCall) frame(kind, from, data, reason string) []byte {
	return eventFrame("call.signal", callSignal{ConversationID: c.conversationID, CallID: c.id, Kind: kind, FromUserID: from, Data: data, Reason: reason})
}

var endReasons = map[string]bool{
	"hangup": true, "declined": true, "cancelled": true, "unanswered": true, "busy": true,
	"unavailable": true, "limit": true, "elsewhere": true, "failed": true,
}

// canonicalID accepts lowercase UUIDs only, so IDs compare as strings.
func canonicalID(s string) bool { return messaging.IsValidUUID(s) && s == strings.ToLower(s) }

func (h *Hub) handleCallSignal(ctx context.Context, c *Client, raw json.RawMessage) {
	var p callSignal
	if err := json.Unmarshal(raw, &p); err != nil || !canonicalID(p.ConversationID) || !canonicalID(p.CallID) {
		h.sendErrorFrame(c, "BAD_REQUEST", "Invalid call payload.", "")
		return
	}
	switch p.Kind {
	case "invite", "accept", "end":
	case "offer", "answer":
		if p.Data == "" || len(p.Data) > maxCallDataBytes {
			h.sendErrorFrame(c, "BAD_REQUEST", "Invalid call payload.", "")
			return
		}
	default:
		h.sendErrorFrame(c, "BAD_REQUEST", "Invalid call payload.", "")
		return
	}

	// ponytail: one lock for all calls, held across their queries; per-call
	// locks if call traffic ever makes it visible.
	h.callMu.Lock()
	defer h.callMu.Unlock()
	if h.callsClosed {
		return
	}
	if p.Kind == "invite" {
		h.inviteLocked(ctx, c, p.ConversationID, p.CallID)
		return
	}
	call := h.calls[p.CallID]
	if call == nil || call.conversationID != p.ConversationID {
		return
	}
	peer := call.peerOf(c.userID)
	if peer == "" {
		return
	}
	switch p.Kind {
	case "accept":
		if c.userID != call.callee {
			return
		}
		if call.accepted { // another of their devices was first
			c.enqueue(call.frame("end", c.userID, "", "elsewhere"))
			return
		}
		dbctx, cancel := context.WithTimeout(ctx, callDBTimeout)
		defer cancel()
		if err := h.queries.MarkCallAnswered(dbctx, call.id); err != nil {
			h.callError(ctx, err)
			h.endCallLocked(call, "failed", "")
			return
		}
		call.accepted = true
		call.timer.Stop()
		call.timer = h.callTimer(call, h.cfg.CallSetupTimeout, "failed")
		frame := call.frame("accept", c.userID, "", "")
		h.enqueueToUser(call.caller, frame)
		c.enqueue(frame)
		h.enqueueToUserExcept(call.callee, c, call.frame("end", c.userID, "", "elsewhere"))
	case "offer":
		if c.userID != call.caller || !call.accepted || call.offered {
			return
		}
		call.offered = true
		h.enqueueToUser(peer, call.frame("offer", c.userID, p.Data, ""))
	case "answer":
		if c.userID != call.callee || !call.offered || call.answered {
			return
		}
		call.answered = true
		call.answeredAt = time.Now()
		call.timer.Stop()
		call.timer = h.callTimer(call, h.cfg.CallMaxDuration, "hangup")
		h.enqueueToUser(peer, call.frame("answer", c.userID, p.Data, ""))
	case "end":
		reason := p.Reason
		switch {
		case !call.accepted && c.userID == call.callee:
			call.noMic = reason == "failed" // only its line in the chat says so
			reason = "declined"
		case !call.accepted:
			reason = "cancelled"
		case !endReasons[reason]:
			reason = "hangup"
		}
		h.endCallLocked(call, reason, c.userID)
	}
}

// inviteLocked starts a call, or tells only the sending connection why not.
// Every "may not call this person" case answers "unavailable", and the busy
// check comes after it, so a stranger learns nothing.
func (h *Hub) inviteLocked(ctx context.Context, c *Client, conversationID, callID string) {
	refuse := func(reason string) {
		c.enqueue(eventFrame("call.signal", callSignal{ConversationID: conversationID, CallID: callID, Kind: "end", FromUserID: c.userID, Reason: reason}))
	}
	if live := h.calls[callID]; live != nil {
		// A repeat from a participant must not end the call it belongs to.
		if live.peerOf(c.userID) == "" {
			refuse("unavailable")
		}
		return
	}
	if !h.inviteLimiter.Allow(c.userID) {
		refuse("limit")
		return
	}
	if !h.cfg.CallsEnabled {
		refuse("unavailable")
		return
	}
	ctx, cancel := context.WithTimeout(ctx, callDBTimeout)
	defer cancel()
	peer, allowed, err := h.authorizeTyping(ctx, c.userID, conversationID) // member, accepted, unblocked
	if err != nil || !allowed {
		if err != nil {
			h.callError(ctx, err)
		}
		refuse("unavailable")
		return
	}
	for _, other := range h.calls {
		if other.peerOf(c.userID) != "" || other.peerOf(peer) != "" {
			refuse("busy")
			return
		}
	}
	if h.inOtherHangoutLocked(c.userID, "") || h.inOtherHangoutLocked(peer, "") {
		refuse("busy")
		return
	}
	used, err := h.queries.CallSecondsThisMonth(ctx, c.userID)
	if err != nil {
		h.callError(ctx, err)
		refuse("unavailable")
		return
	}
	// The per-caller share keeps one pair from using up everyone's minutes.
	if used.Total >= int64(h.cfg.CallMinutesPerMonth)*60 || used.ByCaller >= int64(h.cfg.CallMinutesPerUser)*60 {
		refuse("limit")
		return
	}
	member, err := h.queries.GetConversationMember(ctx, dbstore.GetConversationMemberParams{ConversationID: conversationID, UserID: peer})
	if err != nil {
		h.callError(ctx, err)
		refuse("unavailable")
		return
	}
	n, err := h.queries.InsertCall(ctx, dbstore.InsertCallParams{ID: callID, ConversationID: conversationID, CallerID: c.userID})
	if err != nil || n == 0 {
		if err != nil {
			h.callError(ctx, err)
		}
		refuse("unavailable")
		return
	}
	call := &liveCall{
		id: callID, conversationID: conversationID, caller: c.userID, callee: peer,
		drop: map[string]*time.Timer{}, issued: map[string]*int{},
	}
	call.timer = h.callTimer(call, h.cfg.CallRingTimeout, "unanswered")
	h.calls[callID] = call
	h.enqueueToUser(peer, call.frame("invite", c.userID, "", ""))
	if !member.Muted {
		h.OnMessage(peer, conversationID) // content-less push if no tab is in front
	}
}

// callTimer ends the call after d, unless it ended or got a newer timer.
func (h *Hub) callTimer(call *liveCall, d time.Duration, reason string) *time.Timer {
	var timer *time.Timer
	timer = time.AfterFunc(d, func() {
		h.callMu.Lock()
		defer h.callMu.Unlock()
		// timer is read under the lock its assignment was made under.
		if h.callsClosed || h.calls[call.id] != call || call.timer != timer {
			return
		}
		h.endCallLocked(call, reason, "")
	})
	return timer
}

// endCallLocked tells both people, records the end and revokes relay
// credentials. by is who ended it, or "" when the server did.
func (h *Hub) endCallLocked(call *liveCall, reason, by string) {
	delete(h.calls, call.id)
	call.timer.Stop()
	for _, t := range call.drop {
		t.Stop()
	}
	ctx, cancel := context.WithTimeout(context.Background(), callDBTimeout)
	defer cancel()
	declined := !call.accepted && by == call.callee
	if err := h.queries.EndCall(ctx, dbstore.EndCallParams{ID: call.id, Declined: declined}); err != nil {
		h.callError(ctx, err)
	}
	for _, to := range []string{call.caller, call.callee} {
		from := by
		if from == "" {
			from = call.peerOf(to)
		}
		h.enqueueToUser(to, call.frame("end", from, "", reason))
	}
	outcome := call.outcome(reason, by)
	// How far it got and why it ended, never who: enough to see why calls fail.
	h.obs.Event(ctx, slog.LevelInfo, "call.end", call.stage(), reason)
	h.wg.Add(1) // under callMu with calls open, so Close is not yet waiting
	go func() { // not under callMu: it waits for the conversation's lock
		defer h.wg.Done()
		ctx, cancel := context.WithTimeout(context.Background(), callDBTimeout)
		defer cancel()
		// Not found: the chat or an account was deleted meanwhile.
		if err := h.messaging.AddCallNotice(ctx, call.caller, call.conversationID, outcome); err != nil && !errors.Is(err, messaging.ErrNotFound) {
			h.callError(ctx, err)
		}
	}()
	for _, username := range call.turnUsers {
		h.wg.Add(1) // under callMu with calls open, so Close is not yet waiting
		go func() {
			defer h.wg.Done()
			h.revokeTurn(username)
		}()
	}
}

// callUserGone runs when userID's last connection closes.
func (h *Hub) callUserGone(userID string) {
	h.callMu.Lock()
	defer h.callMu.Unlock()
	if h.callsClosed || h.UserConnectionCount(userID) > 0 {
		return
	}
	for _, call := range h.calls {
		switch {
		case call.peerOf(userID) == "":
		case !call.accepted:
			// A ringing callee may be offline: the push is meant to bring them.
			if userID == call.caller {
				h.endCallLocked(call, "failed", "")
			}
		default:
			if t := call.drop[userID]; t != nil {
				t.Stop()
			}
			var timer *time.Timer
			timer = time.AfterFunc(h.cfg.CallReconnectGrace, func() {
				h.callMu.Lock()
				defer h.callMu.Unlock()
				if h.callsClosed || h.calls[call.id] != call || call.drop[userID] != timer || h.UserConnectionCount(userID) > 0 {
					return
				}
				h.endCallLocked(call, "failed", "")
			})
			call.drop[userID] = timer
		}
	}
}

// callUserBack keeps a dropped call alive and rings a callee who just connected.
func (h *Hub) callUserBack(c *Client) {
	h.callMu.Lock()
	defer h.callMu.Unlock()
	for _, call := range h.calls {
		if t := call.drop[c.userID]; t != nil {
			t.Stop()
			delete(call.drop, c.userID)
		}
		if !call.accepted && call.callee == c.userID {
			c.enqueue(call.frame("invite", call.caller, "", ""))
		}
	}
}

func (h *Hub) endCallsBetween(userA, userB string) {
	h.callMu.Lock()
	defer h.callMu.Unlock()
	if h.callsClosed {
		return
	}
	for _, call := range h.calls {
		if call.peerOf(userA) == userB && userB != "" {
			h.endCallLocked(call, "failed", "")
		}
	}
}

func (h *Hub) closeCalls() {
	h.callMu.Lock()
	defer h.callMu.Unlock()
	if h.callsClosed {
		return
	}
	for _, call := range h.calls {
		h.endCallLocked(call, "failed", "")
	}
	h.closeHangoutsLocked()
	h.callsClosed = true
}

// CallsEnabled reports whether voice calls are available.
func (h *Hub) CallsEnabled() bool { return h.cfg.CallsEnabled }

// CallICE returns relay servers for a participant of a live, accepted call, or
// of a hangout, where callID is their join ID. relayOnly is false only when no
// relay is configured (development).
func (h *Hub) CallICE(ctx context.Context, callID, userID string) (servers []turn.ICEServer, relayOnly bool, err error) {
	if !h.cfg.CallsEnabled {
		return nil, false, ErrRelayUnavailable
	}
	h.callMu.Lock()
	issued, users, alive := h.relaySlotLocked(callID, userID)
	switch {
	case issued == nil:
		err = ErrNoCall
	case *issued >= maxICEPerCallUser:
		err = ErrICELimit
	default:
		*issued++
	}
	h.callMu.Unlock()
	if err != nil {
		return nil, false, err
	}
	if h.cfg.Turn == nil {
		return []turn.ICEServer{}, false, nil
	}
	servers, usernames, err := h.cfg.Turn.Issue(ctx)
	if err != nil {
		h.obs.Event(ctx, slog.LevelError, "call.relay", "error", "issue", "error", err.Error())
		return nil, false, ErrRelayUnavailable
	}
	h.callMu.Lock()
	live := !h.callsClosed && alive()
	if live {
		*users = append(*users, usernames...)
	}
	h.callMu.Unlock()
	if !live { // ended while we were asking
		for _, username := range usernames {
			h.revokeTurn(username)
		}
		return nil, false, ErrNoCall
	}
	return servers, true, nil
}

// relaySlotLocked finds where userID's relay credentials for id are counted and
// kept, or nils when they have no business with it.
func (h *Hub) relaySlotLocked(id, userID string) (issued *int, users *[]string, alive func() bool) {
	// A hangout join ID may repeat a stranger's call ID, so only their own call counts.
	if call := h.calls[id]; call != nil && call.peerOf(userID) != "" {
		if !call.accepted {
			return nil, nil, nil
		}
		if call.issued[userID] == nil {
			call.issued[userID] = new(int)
		}
		return call.issued[userID], &call.turnUsers, func() bool { return h.calls[id] == call }
	}
	for _, room := range h.hangouts {
		// Alone there is nobody to connect to, so nothing to relay.
		if _, p := room.find(userID); p != nil && p.joinID == id && len(room.people) > 1 {
			return &p.issued, &p.turnUsers, func() bool { return h.hangouts[room.id] == room && slices.Contains(room.people, p) }
		}
	}
	return nil, nil, nil
}

// revokeTurn runs only for credentials this server issued, so Turn is set.
func (h *Hub) revokeTurn(username string) {
	ctx, cancel := context.WithTimeout(context.Background(), turnRevokeTimeout)
	defer cancel()
	if err := h.cfg.Turn.Revoke(ctx, username); err != nil {
		h.obs.Event(ctx, slog.LevelWarn, "call.relay", "error", "revoke", "error", err.Error())
	}
}

// PurgeOldCalls deletes call records, and their lines in chats, older than 60 days.
func (h *Hub) PurgeOldCalls(ctx context.Context) error {
	return errors.Join(h.queries.DeleteOldCalls(ctx), h.queries.DeleteOldCallNotices(ctx))
}

func (h *Hub) callError(ctx context.Context, err error) {
	h.obs.Event(ctx, slog.LevelError, "call.signal", "error", "db_error", "error", err.Error())
}
