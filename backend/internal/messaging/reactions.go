package messaging

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"time"

	"github.com/jackc/pgx/v5"

	"github.com/Cholan-kinnera/holoraa/backend/internal/store/dbstore"
)

// MaxReactionChars bounds a reaction envelope.
const MaxReactionChars = 32768

// Reaction is one person's encrypted reaction to a message.
type Reaction struct {
	MessageID        string `json:"messageId"`
	UserID           string `json:"userId"`
	ClientReactionID string `json:"clientReactionId"`
	Content          string `json:"content"`
}

type reactionPayload struct {
	ConversationID   string  `json:"conversationId"`
	MessageID        string  `json:"messageId"`
	UserID           string  `json:"userId"`
	ClientReactionID *string `json:"clientReactionId"`
	// Content is null when the reaction was removed.
	Content *string `json:"content"`
}

// SetReaction stores or, when content is nil, removes the caller's reaction.
// Only in an accepted chat with no block; every refusal looks like not found.
func (s *Service) SetReaction(ctx context.Context, callerID, convID, messageID, clientReactionID string, content *string) error {
	if !IsValidUUID(convID) {
		return &ValidationError{Field: "id", Reason: "must be a valid UUID"}
	}
	if !IsValidUUID(messageID) {
		return &ValidationError{Field: "messageId", Reason: "must be a valid UUID"}
	}
	if content != nil {
		if !IsValidUUID(clientReactionID) {
			return &ValidationError{Field: "clientReactionId", Reason: "must be a valid UUID"}
		}
		if len(*content) < 1 || len(*content) > MaxReactionChars {
			return &ValidationError{Field: "content", Reason: "must be between 1 and 32768 characters"}
		}
	}

	tx, err := s.pool.BeginTx(ctx, pgx.TxOptions{IsoLevel: pgx.ReadCommitted})
	if err != nil {
		return fmt.Errorf("begin tx: %w", err)
	}
	defer tx.Rollback(ctx)
	qtx := s.queries.WithTx(tx)

	conv, err := qtx.GetConversationByID(ctx, convID)
	if errors.Is(err, pgx.ErrNoRows) {
		return ErrNotFound
	}
	if err != nil {
		return fmt.Errorf("lookup conv: %w", err)
	}
	targets := []string{Str(conv.UserAID), Str(conv.UserBID)}
	var msgID string
	if conv.Type == groupType {
		if _, _, err := lockGroup(ctx, qtx, callerID, convID); err != nil {
			return err
		}
		if targets, _, err = audience(ctx, qtx, convID, callerID); err != nil {
			return err
		}
		var m dbstore.LockGroupMessageRow
		m, err = qtx.LockGroupMessage(ctx, dbstore.LockGroupMessageParams{ViewerID: callerID, MessageID: messageID, ConversationID: convID})
		msgID = m.ID
	} else {
		if callerID != Str(conv.UserAID) && callerID != Str(conv.UserBID) {
			return ErrNotFound
		}
		// Same lock as sending, so a block cannot land between the check and the write.
		if err := qtx.AcquirePairAdvisoryLock(ctx, dbstore.AcquirePairAdvisoryLockParams{
			UserA: Str(conv.UserAID), UserB: Str(conv.UserBID),
		}); err != nil {
			return fmt.Errorf("pair lock: %w", err)
		}
		blocked, err2 := qtx.CheckIsBlocked(ctx, dbstore.CheckIsBlockedParams{UserA: Str(conv.UserAID), UserB: Str(conv.UserBID)})
		if err2 != nil {
			return fmt.Errorf("check block: %w", err2)
		}
		if blocked || conv.Status != "accepted" {
			return ErrNotFound
		}
		msgID, err = qtx.LockMessageInConversation(ctx, dbstore.LockMessageInConversationParams{MessageID: messageID, ConversationID: convID})
	}
	if errors.Is(err, pgx.ErrNoRows) {
		return ErrNotFound
	}
	if err != nil {
		return fmt.Errorf("lookup message: %w", err)
	}

	payload := reactionPayload{ConversationID: conv.ID, MessageID: msgID, UserID: callerID}
	if content == nil {
		n, err := qtx.DeleteReaction(ctx, dbstore.DeleteReactionParams{MessageID: msgID, UserID: callerID})
		if err != nil {
			return fmt.Errorf("delete reaction: %w", err)
		}
		if n == 0 {
			return nil
		}
	} else {
		if err := qtx.UpsertReaction(ctx, dbstore.UpsertReactionParams{
			MessageID: msgID, UserID: callerID, ClientReactionID: clientReactionID, Content: *content,
		}); err != nil {
			return fmt.Errorf("save reaction: %w", err)
		}
		payload.ClientReactionID, payload.Content = &clientReactionID, content
	}

	env, err := json.Marshal(eventEnvelope{
		V: 1, ID: NewUUID(), Type: "reaction.updated",
		Timestamp: time.Now().UTC().Format(time.RFC3339Nano), Payload: payload,
	})
	if err != nil {
		return fmt.Errorf("marshal reaction event: %w", err)
	}
	if _, err := qtx.InsertOutboxEvent(ctx, dbstore.InsertOutboxEventParams{
		EventType: "reaction.updated", ConversationID: convID, Payload: env, TargetUserIds: targets,
	}); err != nil {
		return fmt.Errorf("insert outbox event: %w", err)
	}
	if err := tx.Commit(ctx); err != nil {
		return fmt.Errorf("commit: %w", err)
	}
	s.wakeRelay()
	return nil
}

// Reactions lists the reactions in one of the caller's chats.
func (s *Service) Reactions(ctx context.Context, callerID, convID string) ([]Reaction, error) {
	if !IsValidUUID(convID) {
		return nil, &ValidationError{Field: "id", Reason: "must be a valid UUID"}
	}
	conv, err := s.queries.GetConversationByID(ctx, convID)
	if errors.Is(err, pgx.ErrNoRows) {
		return nil, ErrNotFound
	}
	if err != nil {
		return nil, fmt.Errorf("lookup conv: %w", err)
	}
	if conv.Type == groupType {
		return s.groupReactions(ctx, callerID, convID)
	}
	if callerID != Str(conv.UserAID) && callerID != Str(conv.UserBID) {
		return nil, ErrNotFound
	}
	rows, err := s.queries.ListReactions(ctx, convID)
	if err != nil {
		return nil, fmt.Errorf("list reactions: %w", err)
	}
	out := make([]Reaction, 0, len(rows))
	for _, r := range rows {
		out = append(out, Reaction{MessageID: r.MessageID, UserID: r.UserID, ClientReactionID: r.ClientReactionID, Content: r.Content})
	}
	return out, nil
}
