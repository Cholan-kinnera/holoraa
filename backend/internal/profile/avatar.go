package profile

import (
	"bytes"
	"context"
	"errors"
	"fmt"
	"image/jpeg"
	"slices"
	"strings"

	"github.com/jackc/pgx/v5"

	"github.com/Cholan-kinnera/holoraa/backend/internal/store/dbstore"
)

const (
	// MaxAvatarUpload bounds the request body of an avatar upload.
	MaxAvatarUpload = 256 << 10
	// maxAvatarSide bounds the decoded picture. The web client sends 256x256.
	maxAvatarSide = 256
)

// characters are the built-in pictures served by the web app from /avatars/.
var characters = []string{"bolt", "echo", "fern", "juno", "mochi", "nova", "orbit", "pip"}

// ValidateAvatarURL accepts an empty value, which clears the avatar, or the
// path of a built-in character. Links to other sites are refused: our CSP would
// block them, and loading them would tell that site who is looking. Uploaded
// pictures are set only by SetAvatar, so nobody can claim another's upload.
func ValidateAvatarURL(raw string) (string, error) {
	s := strings.TrimSpace(raw)
	if s == "" {
		return "", nil
	}
	name, inDir := strings.CutPrefix(s, "/avatars/")
	name, isSVG := strings.CutSuffix(name, ".svg")
	if inDir && isSVG && slices.Contains(characters, name) {
		return s, nil
	}
	return "", &ValidationError{Field: "avatarUrl", Reason: "choose a built-in character or upload a photo"}
}

// normaliseAvatar checks an uploaded JPEG and re-encodes it, which drops EXIF
// data such as location, and anything hidden after the image.
func normaliseAvatar(raw []byte) ([]byte, error) {
	invalid := &ValidationError{Field: "avatar", Reason: "send a JPEG of at most 256 by 256 pixels"}
	// Dimensions are read first so a small file cannot demand a huge buffer.
	cfg, err := jpeg.DecodeConfig(bytes.NewReader(raw))
	if err != nil || cfg.Width < 1 || cfg.Height < 1 || cfg.Width > maxAvatarSide || cfg.Height > maxAvatarSide {
		return nil, invalid
	}
	img, err := jpeg.Decode(bytes.NewReader(raw))
	if err != nil {
		return nil, invalid
	}
	var out bytes.Buffer
	if err := jpeg.Encode(&out, img, &jpeg.Options{Quality: 85}); err != nil {
		return nil, fmt.Errorf("encode avatar: %w", err)
	}
	return out.Bytes(), nil
}

// SetAvatar stores an uploaded picture and points the profile at it.
func (r *Repo) SetAvatar(ctx context.Context, userID string, raw []byte) (Me, error) {
	img, err := normaliseAvatar(raw)
	if err != nil {
		return Me{}, err
	}
	tx, err := r.pool.Begin(ctx)
	if err != nil {
		return Me{}, fmt.Errorf("begin: %w", err)
	}
	defer func() { _ = tx.Rollback(ctx) }()

	q := dbstore.New(tx)
	id, err := q.UpsertAvatar(ctx, dbstore.UpsertAvatarParams{UserID: userID, Image: img})
	if err != nil {
		return Me{}, fmt.Errorf("store avatar: %w", err)
	}
	url := "/avatars/u/" + id
	n, err := q.SetAvatarURL(ctx, dbstore.SetAvatarURLParams{ID: userID, AvatarUrl: &url})
	if err != nil {
		return Me{}, fmt.Errorf("set avatar: %w", err)
	}
	if n != 1 {
		return Me{}, fmt.Errorf("profile for signed-in user is missing")
	}
	if err := tx.Commit(ctx); err != nil {
		return Me{}, fmt.Errorf("commit avatar: %w", err)
	}
	return r.Me(ctx, userID)
}

// Avatar returns an uploaded picture, or ErrNotFound.
func (r *Repo) Avatar(ctx context.Context, id string) ([]byte, error) {
	img, err := r.queries.GetAvatar(ctx, id)
	if errors.Is(err, pgx.ErrNoRows) {
		return nil, ErrNotFound
	}
	if err != nil {
		return nil, fmt.Errorf("read avatar: %w", err)
	}
	return img, nil
}
