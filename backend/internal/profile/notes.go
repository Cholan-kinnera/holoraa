package profile

import (
	"context"
	"fmt"
	"strings"
	"time"
	"unicode"
	"unicode/utf8"

	"github.com/Cholan-kinnera/holoraa/backend/internal/store/dbstore"
)

// MaxNoteRunes is the longest note.
const MaxNoteRunes = 60

// Note is a short status shown for 24 hours. It is not end-to-end encrypted.
type Note struct {
	UserID    string    `json:"userId"`
	Body      string    `json:"body"`
	CreatedAt time.Time `json:"createdAt"`
}

// Notes returns the caller's note and those they may see.
func (r *Repo) Notes(ctx context.Context, userID string) ([]Note, error) {
	rows, err := r.queries.ListNotes(ctx, userID)
	if err != nil {
		return nil, fmt.Errorf("list notes: %w", err)
	}
	out := make([]Note, len(rows))
	for i, row := range rows {
		out[i] = Note{UserID: row.UserID, Body: row.Body, CreatedAt: row.CreatedAt.Time}
	}
	return out, nil
}

// CleanNote trims a note and reports whether it is acceptable: 1 to 60
// characters on one line.
func CleanNote(body string) (string, bool) {
	body = strings.TrimSpace(body)
	n := utf8.RuneCountInString(body)
	ok := utf8.ValidString(body) && n >= 1 && n <= MaxNoteRunes && strings.IndexFunc(body, unicode.IsControl) < 0
	return body, ok
}

// SetNote replaces the caller's note. body must have passed CleanNote.
func (r *Repo) SetNote(ctx context.Context, userID, body string) error {
	// Expired notes are already hidden; this keeps them from piling up.
	if err := r.queries.PurgeExpiredNotes(ctx); err != nil {
		return fmt.Errorf("purge notes: %w", err)
	}
	if err := r.queries.UpsertNote(ctx, dbstore.UpsertNoteParams{UserID: userID, Body: body}); err != nil {
		return fmt.Errorf("save note: %w", err)
	}
	return nil
}

// DeleteNote removes the caller's note.
func (r *Repo) DeleteNote(ctx context.Context, userID string) error {
	if err := r.queries.DeleteNote(ctx, userID); err != nil {
		return fmt.Errorf("delete note: %w", err)
	}
	return nil
}
