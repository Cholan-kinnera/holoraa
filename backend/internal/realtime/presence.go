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

func (h *Hub) isOnline(userID string) bool {
	h.mu.RLock()
	defer h.mu.RUnlock()
	for c := range h.conns[userID] {
		if c.verified {
			return true
		}
	}
	return false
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

// broadcastPresence tells the peers that userID came online or left.
func (h *Hub) broadcastPresence(userID, status string) {
	if status == "offline" {
		ctx, cancel := context.WithTimeout(context.Background(), 2*time.Second)
		defer cancel()
		if err := h.queries.TouchLastSeen(ctx, userID); err != nil {
			h.obs.Event(ctx, slog.LevelError, "ws.error", "error", "last_seen", "error", err.Error())
		}
	}
	now := time.Now()
	data := presenceFrame(userID, status, &now)
	peers := h.presencePeers(userID)
	// A reconnect may have overtaken the queries above; don't announce a stale leave.
	if status == "offline" && h.isOnline(userID) {
		return
	}
	for _, p := range peers {
		if p.visible {
			h.enqueueToUser(p.id, data)
		}
	}
}

// stateOf is what one person may be told about a peer right now.
func (h *Hub) stateOf(p presencePeer) (presenceState, bool) {
	switch {
	case !p.visible:
	case h.isOnline(p.id):
		now := time.Now().UTC()
		return presenceState{UserID: p.id, Status: "online", LastSeenAt: &now}, true
	case p.lastSeen != nil:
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
	online := h.isOnline(userID)
	mine := []presenceState{}
	for _, p := range h.presencePeers(userID) {
		if !p.visible {
			h.enqueueToUser(p.id, presenceFrame(userID, "hidden", nil))
			continue
		}
		if online {
			now := time.Now().UTC()
			h.enqueueToUser(p.id, presenceFrame(userID, "online", &now))
		}
		if state, ok := h.stateOf(p); ok {
			mine = append(mine, state)
		}
	}
	h.enqueueToUser(userID, eventFrame("presence.snapshot", map[string][]presenceState{"presence": mine}))
}
