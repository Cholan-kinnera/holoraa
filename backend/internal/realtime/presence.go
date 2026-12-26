package realtime

import (
	"context"
	"encoding/json"
	"errors"
	"log/slog"
	"time"

	"github.com/Cholan-kinnera/holoraa/backend/internal/messaging"
)

// Presence is sent only between people with an accepted, unblocked chat, and
// only while both share last seen.

// statusOf is "online" if any of the user's live connections is in front,
// "away" if they are all in the background, and "offline" without any.
func (h *Hub) statusOf(userID string) string {
	h.mu.RLock()
	defer h.mu.RUnlock()
	return h.statusLocked(userID)
}

func (h *Hub) statusLocked(userID string) string {
	status := "offline"
	for c := range h.conns[userID] {
		if !c.verified {
			continue
		}
		if !c.away {
			return "online"
		}
		status = "away"
	}
	return status
}

// SetOnAway sets what to call for a message whose recipient has no tab in front.
// It must be called before the hub serves anything, and must not block.
func (h *Hub) SetOnAway(notify func(recipientID, conversationID string)) {
	h.onAway = notify
}

// OnMessage is called after a new message commits.
func (h *Hub) OnMessage(recipientID, conversationID string) {
	if h.onAway != nil && h.statusOf(recipientID) != "online" {
		h.onAway(recipientID, conversationID)
	}
}

// setAway records whether a connection is in the background.
func (h *Hub) setAway(c *Client, away bool) {
	h.mu.Lock()
	before := h.statusLocked(c.userID)
	c.away = away
	after := h.statusLocked(c.userID)
	h.mu.Unlock()
	if before != after {
		h.broadcastPresence(c.userID)
	}
}

// presenceState is one person's status. A nil LastSeenAt means hidden or unknown.
type presenceState struct {
	UserID     string     `json:"userId"`
	Status     string     `json:"status"`
	LastSeenAt *time.Time `json:"lastSeenAt"`
}

func eventFrame(typ string, payload any) []byte { // any: a JSON event payload
	data, err := json.Marshal(map[string]any{ // any: a JSON event envelope
		"v":         1,
		"id":        messaging.NewUUID(),
		"type":      typ,
		"timestamp": time.Now().UTC().Format(time.RFC3339Nano),
		"payload":   payload,
	})
	if err != nil {
		return nil
	}
	return data
}

func presenceFrame(userID, status string, lastSeen *time.Time) []byte {
	return eventFrame("presence.updated", presenceState{UserID: userID, Status: status, LastSeenAt: lastSeen})
}

type presencePeer struct {
	id       string
	lastSeen *time.Time
	visible  bool
}

func (h *Hub) presencePeers(userID string) []presencePeer {
	ctx, cancel := context.WithTimeout(h.ctx, 2*time.Second)
	defer cancel()
	rows, err := h.queries.ListPresencePeersForUser(ctx, userID)
	if err != nil {
		if !errors.Is(err, context.Canceled) {
			h.obs.Event(ctx, slog.LevelError, "ws.error", "error", "presence_peers", "error", err.Error())
		}
		return nil
	}
	peers := make([]presencePeer, 0, len(rows))
	for _, r := range rows {
		if h.isPairBlockedMem(userID, r.PeerID) {
			continue
		}
		p := presencePeer{id: r.PeerID, visible: r.Visible}
		if r.LastSeenAt.Valid {
			p.lastSeen = &r.LastSeenAt.Time
		}
		peers = append(peers, p)
	}
	return peers
}

// broadcastPresence tells the peers where userID stands now.
func (h *Hub) broadcastPresence(userID string) {
	if h.statusOf(userID) == "offline" {
		ctx, cancel := context.WithTimeout(context.Background(), 2*time.Second)
		defer cancel()
		if err := h.queries.TouchLastSeen(ctx, userID); err != nil {
			h.obs.Event(ctx, slog.LevelError, "ws.error", "error", "last_seen", "error", err.Error())
		}
	}
	peers := h.presencePeers(userID)
	// Read after the queries, so a reconnect that overtook them is not undone.
	status := h.statusOf(userID)
	now := time.Now().UTC()
	data := presenceFrame(userID, status, &now)
	for _, p := range peers {
		if p.visible {
			h.enqueueToUser(p.id, data)
		}
	}
}

// stateOf is what one person may be told about a peer right now.
func (h *Hub) stateOf(p presencePeer) (presenceState, bool) {
	if !p.visible {
		return presenceState{}, false
	}
	if status := h.statusOf(p.id); status != "offline" {
		now := time.Now().UTC()
		return presenceState{UserID: p.id, Status: status, LastSeenAt: &now}, true
	}
	if p.lastSeen != nil {
		return presenceState{UserID: p.id, Status: "offline", LastSeenAt: p.lastSeen}, true
	}
	return presenceState{}, false
}

// presenceSnapshot is who is already around, for a new connection.
func (h *Hub) presenceSnapshot(userID string) []presenceState {
	out := []presenceState{}
	for _, p := range h.presencePeers(userID) {
		if state, ok := h.stateOf(p); ok {
			out = append(out, state)
		}
	}
	return out
}

// SyncPresence re-sends presence both ways after something changed who userID
// may see: a setting, an accepted chat or a block. userID gets the whole list in
// one frame, so a long contact list can't overflow its send buffer.
func (h *Hub) SyncPresence(userID string) {
	status := h.statusOf(userID)
	mine := []presenceState{}
	for _, p := range h.presencePeers(userID) {
		if !p.visible {
			h.enqueueToUser(p.id, presenceFrame(userID, "hidden", nil))
			continue
		}
		if status != "offline" {
			now := time.Now().UTC()
			h.enqueueToUser(p.id, presenceFrame(userID, status, &now))
		}
		if state, ok := h.stateOf(p); ok {
			mine = append(mine, state)
		}
	}
	h.enqueueToUser(userID, eventFrame("presence.snapshot", map[string][]presenceState{"presence": mine}))
}
