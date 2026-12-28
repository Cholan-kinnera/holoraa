package messaging

import (
	"context"
	"fmt"
	"strings"
	"unicode"
	"unicode/utf8"

	"github.com/Cholan-kinnera/holoraa/backend/internal/store/dbstore"
)

const nicknameMax = 40

// SetNickname changes what the caller calls the other person in this chat. Both
// see it. An empty nickname removes it.
func (s *Service) SetNickname(ctx context.Context, callerID, convID, raw string) error {
	nickname := strings.TrimSpace(raw)
	if utf8.RuneCountInString(nickname) > nicknameMax {
		return &ValidationError{Field: "nickname", Reason: fmt.Sprintf("must be at most %d characters", nicknameMax)}
	}
	if !utf8.ValidString(nickname) || strings.ContainsFunc(nickname, unicode.IsControl) {
		return &ValidationError{Field: "nickname", Reason: "must not contain control characters"}
	}
	tx, qtx, conv, err := s.lockOpenChat(ctx, callerID, convID)
	if err != nil {
		return err
	}
	defer func() { _ = tx.Rollback(ctx) }()

	next := dbstore.SetConversationNicknamesParams{ConversationID: conv.ID, NicknameA: conv.NicknameA, NicknameB: conv.NicknameB}
	if callerID == Str(conv.UserAID) {
		next.NicknameB = nickname
	} else {
		next.NicknameA = nickname
	}
	if next.NicknameA == conv.NicknameA && next.NicknameB == conv.NicknameB {
		return nil
	}
	if err := qtx.SetConversationNicknames(ctx, next); err != nil {
		return fmt.Errorf("set nickname: %w", err)
	}
	// The notice also tells both apps the new nickname.
	if err := addNotice(ctx, qtx, conv, callerID, "nickname", nickname); err != nil {
		return err
	}
	if err := tx.Commit(ctx); err != nil {
		return fmt.Errorf("commit: %w", err)
	}
	s.wakeRelay()
	return nil
}
