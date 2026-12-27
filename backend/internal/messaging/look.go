package messaging

import (
	"context"
	"fmt"
	"slices"

	"github.com/jackc/pgx/v5"

	"github.com/Cholan-kinnera/holoraa/backend/internal/store/dbstore"
)

var (
	chatThemes     = []string{"default", "ocean", "forest", "sunset", "rose"}
	chatWallpapers = []string{"default", "plain", "aurora", "dusk", "grid"}
)

type lookPayload struct {
	ConversationID string `json:"conversationId"`
	Theme          string `json:"theme"`
	Wallpaper      string `json:"wallpaper"`
}

// lockOpenChat is lockConversation for changes both people see: only in an
// accepted chat with no block. Every refusal looks like not found.
func (s *Service) lockOpenChat(ctx context.Context, callerID, convID string) (pgx.Tx, *dbstore.Queries, dbstore.Conversation, error) {
	tx, qtx, conv, err := s.lockConversation(ctx, callerID, convID)
	if err != nil {
		return nil, nil, conv, err
	}
	blocked, err := qtx.CheckIsBlocked(ctx, dbstore.CheckIsBlockedParams{UserA: Str(conv.UserAID), UserB: Str(conv.UserBID)})
	if err != nil {
		_ = tx.Rollback(ctx)
		return nil, nil, conv, fmt.Errorf("check block: %w", err)
	}
	if blocked || conv.Status != "accepted" {
		_ = tx.Rollback(ctx)
		return nil, nil, conv, ErrNotFound
	}
	return tx, qtx, conv, nil
}

// SetLook changes a chat's theme and wallpaper for both people. Only in an
// accepted chat with no block; every refusal looks like not found.
func (s *Service) SetLook(ctx context.Context, callerID, convID, theme, wallpaper string) error {
	if !slices.Contains(chatThemes, theme) {
		return &ValidationError{Field: "theme", Reason: "is not one of the themes"}
	}
	if !slices.Contains(chatWallpapers, wallpaper) {
		return &ValidationError{Field: "wallpaper", Reason: "is not one of the wallpapers"}
	}
	tx, qtx, conv, err := s.lockOpenChat(ctx, callerID, convID)
	if err != nil {
		return err
	}
	defer func() { _ = tx.Rollback(ctx) }()
	if conv.Theme == theme && conv.Wallpaper == wallpaper {
		return nil
	}
	if err := qtx.SetConversationLook(ctx, dbstore.SetConversationLookParams{ConversationID: conv.ID, Theme: theme, Wallpaper: wallpaper}); err != nil {
		return fmt.Errorf("set chat look: %w", err)
	}
	if err := insertEvent(ctx, qtx, conv, "look.updated", lookPayload{ConversationID: conv.ID, Theme: theme, Wallpaper: wallpaper}); err != nil {
		return err
	}
	if conv.Theme != theme {
		if err := addNotice(ctx, qtx, conv, callerID, "theme", theme); err != nil {
			return err
		}
	}
	if conv.Wallpaper != wallpaper {
		if err := addNotice(ctx, qtx, conv, callerID, "wallpaper", wallpaper); err != nil {
			return err
		}
	}
	if err := tx.Commit(ctx); err != nil {
		return fmt.Errorf("commit: %w", err)
	}
	s.wakeRelay()
	return nil
}
