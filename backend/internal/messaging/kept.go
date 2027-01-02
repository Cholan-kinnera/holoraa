package messaging

import (
	"context"
	"errors"
	"fmt"

	"github.com/jackc/pgx/v5"

	"github.com/Cholan-kinnera/holoraa/backend/internal/store/dbstore"
)

// Keep adds a message to the page both people share. Only in an accepted chat
// with no block, and never a temporary message or a Holoshot; every refusal looks like not
// found. Keeping twice is fine.
func (s *Service) Keep(ctx context.Context, callerID, convID, messageID string) error {
	// The same locks as delete and temp purge, so a message cannot go between
	// the checks and the insert.
	tx, qtx, conv, err := s.lockConversation(ctx, callerID, convID)
	if err != nil {
		return err
	}
	defer func() { _ = tx.Rollback(ctx) }()
	if !IsValidUUID(messageID) {
		return &ValidationError{Field: "messageId", Reason: "must be a valid UUID"}
	}
	blocked, err := qtx.CheckIsBlocked(ctx, dbstore.CheckIsBlockedParams{UserA: Str(conv.UserAID), UserB: Str(conv.UserBID)})
	if err != nil {
		return fmt.Errorf("check block: %w", err)
	}
	if blocked || conv.Status != "accepted" {
		return ErrNotFound
	}
	m, err := qtx.GetMessageInConversation(ctx, dbstore.GetMessageInConversationParams{ID: messageID, ConversationID: convID})
	if errors.Is(err, pgx.ErrNoRows) {
		return ErrNotFound
	}
	if err != nil {
		return fmt.Errorf("lookup message: %w", err)
	}
	if m.DeletedAt.Valid || m.Temporary || m.ViewOnce {
		return ErrNotFound
	}
	if err := qtx.KeepMessage(ctx, dbstore.KeepMessageParams{MessageID: messageID, ConversationID: convID}); err != nil {
		return fmt.Errorf("keep message: %w", err)
	}
	if err := tx.Commit(ctx); err != nil {
		return fmt.Errorf("commit keep: %w", err)
	}
	return nil
}

// Unkeep takes a message off the shared page; either person may, except one the
// other has blocked: they no longer change what the blocker sees.
func (s *Service) Unkeep(ctx context.Context, callerID, convID, messageID string) error {
	conv, err := s.memberConversation(ctx, callerID, convID)
	if err != nil {
		return err
	}
	peerID := Str(conv.UserAID)
	if peerID == callerID {
		peerID = Str(conv.UserBID)
	}
	block, err := s.queries.GetBlockRelationship(ctx, dbstore.GetBlockRelationshipParams{CallerID: callerID, PeerID: peerID})
	if err != nil {
		return fmt.Errorf("check block: %w", err)
	}
	if block.PeerBlockedCaller {
		return ErrNotFound
	}
	if !IsValidUUID(messageID) {
		return &ValidationError{Field: "messageId", Reason: "must be a valid UUID"}
	}
	if err := s.queries.UnkeepMessage(ctx, dbstore.UnkeepMessageParams{MessageID: messageID, ConversationID: convID}); err != nil {
		return fmt.Errorf("unkeep message: %w", err)
	}
	return nil
}

// Kept lists the shared page's messages, newest first.
func (s *Service) Kept(ctx context.Context, callerID, convID string) ([]Message, error) {
	if _, err := s.memberConversation(ctx, callerID, convID); err != nil {
		return nil, err
	}
	rows, err := s.queries.ListKeptMessages(ctx, convID)
	if err != nil {
		return nil, fmt.Errorf("list kept: %w", err)
	}
	msgs := make([]Message, 0, len(rows))
	for _, r := range rows {
		msgs = append(msgs, msgFromRow(dbstore.Message(r)))
	}
	return msgs, nil
}

// memberConversation returns a conversation only to one of its two people.
func (s *Service) memberConversation(ctx context.Context, callerID, convID string) (dbstore.Conversation, error) {
	var none dbstore.Conversation
	if !IsValidUUID(convID) {
		return none, &ValidationError{Field: "id", Reason: "must be a valid UUID"}
	}
	conv, err := s.queries.GetConversationByID(ctx, convID)
	if errors.Is(err, pgx.ErrNoRows) {
		return none, ErrNotFound
	}
	if err != nil {
		return none, fmt.Errorf("lookup conv: %w", err)
	}
	if callerID != Str(conv.UserAID) && callerID != Str(conv.UserBID) {
		return none, ErrNotFound
	}
	return conv, nil
}
