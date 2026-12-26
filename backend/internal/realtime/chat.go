package realtime

import (
	"context"
	"encoding/json"
	"errors"
	"log/slog"
	"time"

	"github.com/Cholan-kinnera/holoraa/backend/internal/messaging"
)

// Temp chat needs to know when someone leaves a chat. Going back or closing the
// tab counts at once; hiding the app or losing the connection counts only if
// they do not return within the grace period.

type chatKey struct{ userID, conversationID string }

func (h *Hub) handleChat(c *Client, raw json.RawMessage, enter bool) {
	var p struct {
		ConversationID string `json:"conversationId"`
	}
	if err := json.Unmarshal(raw, &p); err != nil || !messaging.IsValidUUID(p.ConversationID) {
		h.sendErrorFrame(c, "BAD_REQUEST", "Invalid chat payload.", "")
		return
	}
	// A dropped frame still ends in a purge: the socket closing starts the grace period.
	if !h.chatLimiter.Allow(c.userID) {
		return
	}
	h.mu.Lock()
	old := c.chat
	switch {
	case enter:
		c.chat = p.ConversationID
		h.stopChatTimerLocked(chatKey{c.userID, p.ConversationID})
	case old == p.ConversationID:
		c.chat = ""
	default:
		h.mu.Unlock()
		return
	}
	current, away := c.chat, c.away
	h.mu.Unlock()
	if old != "" && old != current {
		h.leftChat(c.userID, old)
	}
	// A hidden tab that reconnects reports "away" before it names its chat.
	if enter && away {
		h.leftChatLater(c.userID, current)
	}
}

// awayChanged starts or cancels the grace period for the chat on a hidden tab.
func (h *Hub) awayChanged(c *Client, away bool) {
	h.mu.Lock()
	chat := c.chat
	if !away && chat != "" {
		h.stopChatTimerLocked(chatKey{c.userID, chat})
	}
	h.mu.Unlock()
	if away && chat != "" {
		h.leftChatLater(c.userID, chat)
	}
}

// chatOpenLocked reports whether any of the user's connections has the chat
// open, and whether one of those is in front.
func (h *Hub) chatOpenLocked(userID, conversationID string) (open, visible bool) {
	for c := range h.conns[userID] {
		if c.chat == conversationID {
			open = true
			visible = visible || !c.away
		}
	}
	return open, visible
}

func (h *Hub) stopChatTimerLocked(k chatKey) {
	if t, ok := h.chatTimers[k]; ok {
		t.Stop()
		delete(h.chatTimers, k)
	}
}

func (h *Hub) isClosed() bool {
	h.mu.RLock()
	defer h.mu.RUnlock()
	return h.closed
}

// leftChat handles a deliberate leave.
func (h *Hub) leftChat(userID, conversationID string) {
	h.mu.RLock()
	open, visible := h.chatOpenLocked(userID, conversationID)
	h.mu.RUnlock()
	switch {
	case visible:
	case open:
		h.leftChatLater(userID, conversationID)
	default:
		h.purgeChat(userID, conversationID)
	}
}

// leftChatLater purges after the grace period unless the user is back by then.
func (h *Hub) leftChatLater(userID, conversationID string) {
	k := chatKey{userID, conversationID}
	h.mu.Lock()
	defer h.mu.Unlock()
	if _, visible := h.chatOpenLocked(userID, conversationID); visible || h.closed {
		return
	}
	h.stopChatTimerLocked(k)
	h.chatTimers[k] = time.AfterFunc(h.chatGrace(), func() {
		h.mu.Lock()
		_, visible := h.chatOpenLocked(userID, conversationID)
		if h.closed || visible {
			h.mu.Unlock()
			return
		}
		delete(h.chatTimers, k)
		h.wg.Add(1) // under mu, so Close cannot already be waiting
		h.mu.Unlock()
		defer h.wg.Done()
		h.purgeChat(userID, conversationID)
	})
}

// OnTemporaryMessage covers a send that lands after its sender already left.
func (h *Hub) OnTemporaryMessage(senderID, conversationID string) {
	h.leftChatLater(senderID, conversationID)
}

// purgeChat deletes the chat's temporary messages. PurgeTemporary checks that
// userID belongs to the conversation.
func (h *Hub) purgeChat(userID, conversationID string) {
	ctx, cancel := context.WithTimeout(context.Background(), 30*time.Second)
	defer cancel()
	if err := h.messaging.PurgeTemporary(ctx, userID, conversationID); err != nil {
		h.obs.Event(ctx, slog.LevelWarn, "ws.error", "error", "temp_purge", "error", err.Error())
		if !errors.Is(err, messaging.ErrNotFound) {
			h.leftChatLater(userID, conversationID) // try again
		}
	}
}
