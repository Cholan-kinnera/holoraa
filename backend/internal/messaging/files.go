package messaging

import (
	"context"
	"errors"
	"fmt"
	"strings"

	"github.com/jackc/pgx/v5"

	"github.com/Cholan-kinnera/holoraa/backend/internal/objectstore"
	"github.com/Cholan-kinnera/holoraa/backend/internal/store/dbstore"
)

// Limits below R2's free 10 GB. Sizes are of the encrypted file.
const (
	MaxFileBytes      = 5 << 20
	maxFilesPerPerson = 300 << 20
	maxFilesTotal     = 8 << 30
)

var (
	// ErrFilesOff means no bucket is configured.
	ErrFilesOff = errors.New("files are not configured")
	// ErrFileSpace means the caller, or everyone together, has no space left.
	ErrFileSpace = errors.New("no file space left")
)

// SetFileStore turns on photos and voice notes. Call it before serving.
func (s *Service) SetFileStore(c *objectstore.Client) { s.files = c }

// FilesEnabled reports whether photos and voice notes work.
func (s *Service) FilesEnabled() bool { return s.files != nil }

// CreateFile reserves space for one encrypted file and returns a link to
// upload it. The browser picks fileID, and may ask again until the file is sent.
// Only in an accepted chat with no block.
func (s *Service) CreateFile(ctx context.Context, callerID, convID, fileID string, size int64) (string, error) {
	if s.files == nil {
		return "", ErrFilesOff
	}
	if !IsValidUUID(fileID) {
		return "", &ValidationError{Field: "id", Reason: "must be a valid UUID"}
	}
	if size < 1 || size > MaxFileBytes {
		return "", &ValidationError{Field: "size", Reason: "must be from 1 byte to 5 MB"}
	}
	isGroup, err := s.inGroup(ctx, callerID, convID)
	if err != nil {
		return "", err
	}
	if !isGroup {
		conv, err := s.memberConversation(ctx, callerID, convID)
		if err != nil {
			return "", err
		}
		blocked, err := s.queries.CheckIsBlocked(ctx, dbstore.CheckIsBlockedParams{UserA: Str(conv.UserAID), UserB: Str(conv.UserBID)})
		if err != nil {
			return "", fmt.Errorf("check block: %w", err)
		}
		if blocked || conv.Status != "accepted" {
			return "", ErrForbidden
		}
	}
	tx, err := s.pool.Begin(ctx)
	if err != nil {
		return "", fmt.Errorf("begin tx: %w", err)
	}
	defer func() { _ = tx.Rollback(ctx) }()
	qtx := s.queries.WithTx(tx)
	if err := qtx.LockFileSpace(ctx); err != nil {
		return "", fmt.Errorf("lock file space: %w", err)
	}
	used, err := qtx.FileSpaceUsed(ctx, dbstore.FileSpaceUsedParams{UserID: callerID, ID: fileID})
	if err != nil {
		return "", fmt.Errorf("file space: %w", err)
	}
	if used.Total+size > maxFilesTotal || used.ByUser+size > maxFilesPerPerson {
		return "", ErrFileSpace
	}
	n, err := qtx.InsertFile(ctx, dbstore.InsertFileParams{
		ID: fileID, ConversationID: convID, UserID: callerID, Size: int32(size), // at most MaxFileBytes
	})
	if err != nil {
		return "", fmt.Errorf("insert file: %w", err)
	}
	if n != 1 {
		return "", &ValidationError{Field: "id", Reason: "is already used"}
	}
	link, err := s.files.PutURL(strings.ToLower(fileID), size)
	if err != nil {
		return "", err
	}
	if err := tx.Commit(ctx); err != nil {
		return "", fmt.Errorf("commit file: %w", err)
	}
	return link, nil
}

// FileLink returns a link to read a file, for the two people in its chat, while
// its message exists.
func (s *Service) FileLink(ctx context.Context, callerID, fileID string) (string, error) {
	if s.files == nil {
		return "", ErrFilesOff
	}
	if !IsValidUUID(fileID) {
		return "", ErrNotFound
	}
	ok, err := s.queries.CanReadFile(ctx, dbstore.CanReadFileParams{ID: fileID, UserID: callerID})
	if err != nil {
		return "", fmt.Errorf("lookup file: %w", err)
	}
	if !ok {
		return "", ErrNotFound
	}
	return s.files.GetURL(strings.ToLower(fileID))
}

// checkUploaded makes sure the caller's file reached the bucket at the size it
// was given space for. A file already sent passes: that is a repeated request,
// which the send recognises.
func (s *Service) checkUploaded(ctx context.Context, callerID, convID, fileID string) error {
	if s.files == nil {
		return ErrFilesOff
	}
	missing := &ValidationError{Field: "fileId", Reason: "must be a file you uploaded to this chat"}
	if !IsValidUUID(fileID) {
		return missing
	}
	f, err := s.queries.GetOwnFile(ctx, dbstore.GetOwnFileParams{ID: fileID, UserID: callerID, ConversationID: convID})
	if errors.Is(err, pgx.ErrNoRows) {
		return missing
	}
	if err != nil {
		return fmt.Errorf("lookup file: %w", err)
	}
	if f.Sent {
		return nil
	}
	size, err := s.files.Size(ctx, strings.ToLower(fileID))
	if errors.Is(err, objectstore.ErrNotFound) || (err == nil && size != int64(f.Size)) {
		return missing
	}
	return err
}

// SweepFiles lets go of files older than 30 days that nobody kept, then deletes
// every stored file that has no message left.
func (s *Service) SweepFiles(ctx context.Context) error {
	if s.files == nil {
		return nil
	}
	if err := s.queries.ExpireFiles(ctx); err != nil {
		return fmt.Errorf("expire files: %w", err)
	}
	ids, err := s.queries.ClaimDeadFiles(ctx)
	if err != nil {
		return fmt.Errorf("claim dead files: %w", err)
	}
	var errs []error
	for _, id := range ids {
		if len(errs) == 5 { // the bucket is down, not one bad file
			break
		}
		// The row goes last: while it exists the file is counted and retried.
		if err := s.files.Delete(ctx, id); err != nil {
			errs = append(errs, err)
			continue
		}
		if err := s.queries.DeleteFile(ctx, id); err != nil {
			errs = append(errs, fmt.Errorf("delete file row: %w", err))
		}
	}
	return errors.Join(errs...)
}
