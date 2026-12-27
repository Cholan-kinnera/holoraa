package messaging

import (
	"context"
	"errors"
	"fmt"
	"time"

	"github.com/jackc/pgx/v5"

	"github.com/Cholan-kinnera/holoraa/backend/internal/store/dbstore"
)

// Notice is a line in a chat about something one of the two people changed.
type Notice struct {
	ID        string    `json:"id"`
	UserID    string    `json:"userId"`
	Kind      string    `json:"kind"`
	Value     string    `json:"value"`
	CreatedAt time.Time `json:"createdAt"`
}

type noticePayload struct {
	ConversationID string `json:"conversationId"`
	Notice         Notice `json:"notice"`
}

func noticeFromRow(r dbstore.ChatNotice) Notice {
	return Notice{ID: r.ID, UserID: r.ActorID, Kind: r.Kind, Value: r.Value, CreatedAt: r.CreatedAt.Time}
}

// addNotice records what actorID changed and tells both people. It runs inside
// lockConversation's transaction, so the line exists only if the change does.
// The same change again within 5 minutes updates its line instead.
func addNotice(ctx context.Context, qtx *dbstore.Queries, conv dbstore.Conversation, actorID, kind, value string) error {
	row, err := qtx.RefreshRecentNotice(ctx, dbstore.RefreshRecentNoticeParams{
		ConversationID: conv.ID, ActorID: actorID, Kind: kind, Value: value,
	})
	if errors.Is(err, pgx.ErrNoRows) {
		row, err = qtx.InsertNotice(ctx, dbstore.InsertNoticeParams{
			ConversationID: conv.ID, ActorID: actorID, Kind: kind, Value: value,
		})
	}
	if err != nil {
		return fmt.Errorf("add notice: %w", err)
	}
	if err := qtx.TrimNotices(ctx, conv.ID); err != nil {
		return fmt.Errorf("trim notices: %w", err)
	}
	return insertEvent(ctx, qtx, conv, "chat.notice", noticePayload{ConversationID: conv.ID, Notice: noticeFromRow(row)})
}

// Notices lists a chat's newest notices, newest first, for its two people only.
func (s *Service) Notices(ctx context.Context, callerID, convID string) ([]Notice, error) {
	if _, err := s.memberConversation(ctx, callerID, convID); err != nil {
		return nil, err
	}
	rows, err := s.queries.ListNotices(ctx, convID)
	if err != nil {
		return nil, fmt.Errorf("list notices: %w", err)
	}
	notices := make([]Notice, 0, len(rows))
	for _, r := range rows {
		notices = append(notices, noticeFromRow(r))
	}
	return notices, nil
}
