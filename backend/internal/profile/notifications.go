package profile

import (
	"context"
	"fmt"
	"time"

	"github.com/jackc/pgx/v5/pgtype"

	"github.com/Cholan-kinnera/holoraa/backend/internal/store/dbstore"
)

// Notification is one thing another person did: "follow", "request", "accepted" or
// "missed_call".
type Notification struct {
	Kind           string    `json:"kind"`
	At             time.Time `json:"at"`
	ConversationID *string   `json:"conversationId"`
	Username       string    `json:"username"`
	DisplayName    *string   `json:"displayName"`
	AvatarURL      *string   `json:"avatarUrl"`
	Unread         bool      `json:"unread"`
}

// Notifications returns userID's newest notifications.
func (r *Repo) Notifications(ctx context.Context, userID string) ([]Notification, error) {
	rows, err := r.queries.ListNotifications(ctx, userID)
	if err != nil {
		return nil, fmt.Errorf("list notifications: %w", err)
	}
	out := make([]Notification, len(rows))
	for i, row := range rows {
		n := Notification{
			Kind: row.Kind, At: row.At.Time, ConversationID: row.ConversationID,
			DisplayName: row.DisplayName, AvatarURL: row.AvatarUrl, Unread: row.Unread,
		}
		if row.Username != nil {
			n.Username = *row.Username
		}
		out[i] = n
	}
	return out, nil
}

// MarkNotificationsSeen marks everything up to through as read.
func (r *Repo) MarkNotificationsSeen(ctx context.Context, userID string, through time.Time) error {
	if err := r.queries.MarkNotificationsSeen(ctx, dbstore.MarkNotificationsSeenParams{
		UserID: userID, Through: pgtype.Timestamptz{Time: through, Valid: true},
	}); err != nil {
		return fmt.Errorf("mark notifications seen: %w", err)
	}
	return nil
}
