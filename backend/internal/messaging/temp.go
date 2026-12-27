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

type tempPayload struct {
	ConversationID string `json:"conversationId"`
	Enabled        bool   `json:"enabled"`
}

// lockConversation opens a transaction holding the same locks as SendMessage, on
// a conversation callerID belongs to.
func (s *Service) lockConversation(ctx context.Context, callerID, convID string) (pgx.Tx, *dbstore.Queries, dbstore.Conversation, error) {
	var none dbstore.Conversation
	if !IsValidUUID(convID) {
		return nil, nil, none, &ValidationError{Field: "id", Reason: "must be a valid UUID"}
	}
	tx, err := s.pool.BeginTx(ctx, pgx.TxOptions{IsoLevel: pgx.ReadCommitted})
	if err != nil {
		return nil, nil, none, fmt.Errorf("begin tx: %w", err)
	}
	qtx := s.queries.WithTx(tx)
	conv, err := func() (dbstore.Conversation, error) {
		conv, err := qtx.GetConversationByID(ctx, convID)
		if errors.Is(err, pgx.ErrNoRows) {
			return none, ErrNotFound
		}
		if err != nil {
			return none, fmt.Errorf("lookup conv: %w", err)
		}
		if callerID != Str(conv.UserAID) && callerID != Str(conv.UserBID) {
			return none, ErrNotFound
		}
		if err := qtx.AcquirePairAdvisoryLock(ctx, dbstore.AcquirePairAdvisoryLockParams{
			UserA: Str(conv.UserAID), UserB: Str(conv.UserBID),
		}); err != nil {
			return none, fmt.Errorf("pair lock: %w", err)
		}
		return qtx.GetConversationForUpdate(ctx, convID)
	}()
	if err != nil {
		_ = tx.Rollback(ctx)
		return nil, nil, none, err
	}
	return tx, qtx, conv, nil
}

func insertEvent(ctx context.Context, qtx *dbstore.Queries, conv dbstore.Conversation, eventType string, payload any) error {
	env, err := json.Marshal(eventEnvelope{
		V: 1, ID: NewUUID(), Type: eventType,
		Timestamp: time.Now().UTC().Format(time.RFC3339Nano), Payload: payload,
	})
	if err != nil {
		return fmt.Errorf("marshal %s event: %w", eventType, err)
	}
	if _, err := qtx.InsertOutboxEvent(ctx, dbstore.InsertOutboxEventParams{
		EventType: eventType, ConversationID: conv.ID, Payload: env,
		TargetUserIds: []string{Str(conv.UserAID), Str(conv.UserBID)},
	}); err != nil {
		return fmt.Errorf("insert outbox event: %w", err)
	}
	return nil
}

// SetTemporary switches temp chat for both people. Only in an accepted chat with
// no block; every refusal looks like not found.
func (s *Service) SetTemporary(ctx context.Context, callerID, convID string, enabled bool) error {
	tx, qtx, conv, err := s.lockConversation(ctx, callerID, convID)
	if err != nil {
		return err
	}
	defer func() { _ = tx.Rollback(ctx) }()
	blocked, err := qtx.CheckIsBlocked(ctx, dbstore.CheckIsBlockedParams{UserA: Str(conv.UserAID), UserB: Str(conv.UserBID)})
	if err != nil {
		return fmt.Errorf("check block: %w", err)
	}
	if blocked || conv.Status != "accepted" {
		return ErrNotFound
	}
	if conv.TempOn == enabled {
		return nil
	}
	if err := qtx.SetConversationTemp(ctx, dbstore.SetConversationTempParams{ConversationID: conv.ID, TempOn: enabled}); err != nil {
		return fmt.Errorf("set temp chat: %w", err)
	}
	if err := insertEvent(ctx, qtx, conv, "temp.updated", tempPayload{ConversationID: conv.ID, Enabled: enabled}); err != nil {
		return err
	}
	if !enabled {
		if _, err := deleteTemporary(ctx, qtx, conv, true); err != nil {
			return err
		}
	}
	if err := tx.Commit(ctx); err != nil {
		return fmt.Errorf("commit: %w", err)
	}
	s.wakeRelay()
	return nil
}

// PurgeTemporary deletes the temporary messages that have been seen, because
// callerID left the conversation, and tells both people's devices. A block does
// not stop it.
func (s *Service) PurgeTemporary(ctx context.Context, callerID, convID string) error {
	return s.purgeTemporary(ctx, callerID, convID, true)
}

// PurgeStaleTemporary deletes temporary messages older than 24 hours in every
// conversation. After a restart everyone has left, so includeSeen is then true.
func (s *Service) PurgeStaleTemporary(ctx context.Context, includeSeen bool) error {
	convs, err := s.queries.ListPurgeableTemporaryConversations(ctx, includeSeen)
	if err != nil {
		return fmt.Errorf("list temporary chats: %w", err)
	}
	var errs []error
	for _, c := range convs {
		errs = append(errs, s.purgeTemporary(ctx, c.UserAID, c.ID, includeSeen))
	}
	return errors.Join(errs...)
}

func (s *Service) purgeTemporary(ctx context.Context, callerID, convID string, includeSeen bool) error {
	tx, qtx, conv, err := s.lockConversation(ctx, callerID, convID)
	if err != nil {
		return err
	}
	defer func() { _ = tx.Rollback(ctx) }()
	n, err := deleteTemporary(ctx, qtx, conv, includeSeen)
	if err != nil || n == 0 {
		return err
	}
	if err := tx.Commit(ctx); err != nil {
		return fmt.Errorf("commit: %w", err)
	}
	s.wakeRelay()
	return nil
}

// deleteTemporary runs inside lockConversation's transaction.
func deleteTemporary(ctx context.Context, qtx *dbstore.Queries, conv dbstore.Conversation, includeSeen bool) (int, error) {
	// Deleting a message updates read markers on the member rows. Lock those
	// first, in the order MarkRead does, so the two cannot deadlock.
	if err := qtx.LockConversationMembers(ctx, conv.ID); err != nil {
		return 0, fmt.Errorf("lock members: %w", err)
	}
	deleted, err := qtx.DeleteTemporaryMessages(ctx, dbstore.DeleteTemporaryMessagesParams{
		ConversationID: conv.ID, IncludeSeen: includeSeen,
	})
	if err != nil {
		return 0, fmt.Errorf("delete temporary messages: %w", err)
	}
	if len(deleted) == 0 {
		return 0, nil
	}
	ids := make([]string, len(deleted))
	for i, m := range deleted {
		ids[i] = m.ID
	}
	// One statement each, however many messages there were.
	if err := qtx.DeleteOutboxEventsForMessages(ctx, dbstore.DeleteOutboxEventsForMessagesParams{
		ConversationID: conv.ID, MessageIds: ids,
	}); err != nil {
		return 0, fmt.Errorf("drop message events: %w", err)
	}
	if err := qtx.RedactOutboxSnippetsForMessages(ctx, dbstore.RedactOutboxSnippetsForMessagesParams{
		ConversationID: conv.ID, MessageIds: ids,
	}); err != nil {
		return 0, fmt.Errorf("redact message previews: %w", err)
	}
	for _, m := range deleted {
		if err := insertEvent(ctx, qtx, conv, "message.deleted", messageDeletedPayload{
			MessageID: m.ID, ConversationID: conv.ID, SequenceNum: m.SequenceNum,
		}); err != nil {
			return 0, err
		}
	}
	return len(deleted), nil
}

// notifyRead tells the hub that userID read further. If they already left the
// chat (the read can land after the leave), what they just saw must still go.
func (s *Service) notifyRead(userID, conversationID string) {
	s.hooksMu.RLock()
	n := s.blockNotifier
	s.hooksMu.RUnlock()
	if h, ok := n.(interface{ OnRead(string, string) }); ok {
		h.OnRead(userID, conversationID)
	}
}

// notifyMessage tells the hub a new message is for recipientID, who may need
// waking.
func (s *Service) notifyMessage(recipientID, conversationID string) {
	s.hooksMu.RLock()
	n := s.blockNotifier
	s.hooksMu.RUnlock()
	if h, ok := n.(interface{ OnMessage(string, string) }); ok {
		h.OnMessage(recipientID, conversationID)
	}
}
