package messaging

import (
	"context"
	"crypto/ed25519"
	"encoding/base64"
	"encoding/binary"
	"errors"
	"fmt"
	"strings"

	"github.com/jackc/pgx/v5"

	"github.com/Cholan-kinnera/holoraa/backend/internal/store/dbstore"
)

// End-to-end encryption support (ADR 0011). The server stores public device
// keys and relays envelopes; it never sees plaintext or private keys.

// EnvelopePrefix marks an end-to-end encrypted message body.
const EnvelopePrefix = "e2e1."

// MaxEnvelopeChars bounds an envelope: 4000 characters of text padded and
// encrypted, plus one sealed key per device: 12 people with 10 devices each.
const MaxEnvelopeChars = 65536

// encKeySigContext is what a device's identity key signs, with the key ID and
// the encryption key appended. The browser signs the same bytes.
const encKeySigContext = "holoraa/e2e/v1/enc-key"

// IsEnvelope reports whether s has the shape of an encrypted envelope: the
// prefix, then base64url segments separated by dots. The server cannot check
// more than the shape; recipients authenticate the contents.
func IsEnvelope(s string) bool {
	if !strings.HasPrefix(s, EnvelopePrefix) || len(s) > MaxEnvelopeChars || len(s) == len(EnvelopePrefix) {
		return false
	}
	for _, r := range s[len(EnvelopePrefix):] {
		switch {
		case r >= 'A' && r <= 'Z', r >= 'a' && r <= 'z', r >= '0' && r <= '9', r == '-', r == '_', r == '.':
		default:
			return false
		}
	}
	return true
}

// Device is one browser's public keys, as published to the server.
type Device struct {
	ID          string `json:"id"`
	UserID      string `json:"userId"`
	IdentityKey string `json:"identityKey"`
	EncKey      string `json:"encKey"`
	EncKeyID    int32  `json:"encKeyId"`
	EncKeySig   string `json:"encKeySig"`
}

// DeviceKeys is a device's key bundle as uploaded, base64url without padding.
type DeviceKeys struct {
	IdentityKey string
	EncKey      string
	EncKeyID    int32
	EncKeySig   string
}

var b64 = base64.RawURLEncoding

// decodeKeys checks lengths and the identity key's signature over the
// encryption key, so a malformed or unsigned bundle is never stored.
func decodeKeys(k DeviceKeys) (identity, enc, sig []byte, err error) {
	bad := &ValidationError{Field: "keys", Reason: "must be a signed X25519 key with an Ed25519 identity key"}
	if identity, err = b64.DecodeString(k.IdentityKey); err != nil || len(identity) != ed25519.PublicKeySize {
		return nil, nil, nil, bad
	}
	if enc, err = b64.DecodeString(k.EncKey); err != nil || len(enc) != 32 {
		return nil, nil, nil, bad
	}
	if sig, err = b64.DecodeString(k.EncKeySig); err != nil || len(sig) != ed25519.SignatureSize {
		return nil, nil, nil, bad
	}
	if k.EncKeyID < 1 {
		return nil, nil, nil, bad
	}
	if !ed25519.Verify(identity, encKeySignedBytes(k.EncKeyID, enc), sig) {
		return nil, nil, nil, bad
	}
	return identity, enc, sig, nil
}

func encKeySignedBytes(keyID int32, enc []byte) []byte {
	msg := make([]byte, 0, len(encKeySigContext)+4+len(enc))
	msg = append(msg, encKeySigContext...)
	msg = binary.BigEndian.AppendUint32(msg, uint32(keyID))
	return append(msg, enc...)
}

// PublishDevice registers the caller's device or refreshes it, rotating the
// encryption key when a newer signed key is sent. A user keeps at most 10
// devices; the one seen least recently is removed first.
func (s *Service) PublishDevice(ctx context.Context, callerID string, k DeviceKeys) (Device, error) {
	identity, enc, sig, err := decodeKeys(k)
	if err != nil {
		return Device{}, err
	}
	tx, err := s.pool.BeginTx(ctx, pgx.TxOptions{})
	if err != nil {
		return Device{}, fmt.Errorf("begin tx: %w", err)
	}
	defer tx.Rollback(ctx)
	qtx := s.queries.WithTx(tx)
	row, err := qtx.UpsertDevice(ctx, dbstore.UpsertDeviceParams{
		UserID: callerID, IdentityKey: identity, EncKey: enc, EncKeyID: k.EncKeyID, EncKeySig: sig,
	})
	if err != nil {
		return Device{}, fmt.Errorf("upsert device: %w", err)
	}
	if err := qtx.EvictOldDevices(ctx, callerID); err != nil {
		return Device{}, fmt.Errorf("evict devices: %w", err)
	}
	if err := tx.Commit(ctx); err != nil {
		return Device{}, fmt.Errorf("commit: %w", err)
	}
	return deviceFromRow(row), nil
}

// ConversationDevices lists the public keys of both members' devices. Only a
// member may ask.
func (s *Service) ConversationDevices(ctx context.Context, callerID, convID string) ([]Device, error) {
	if !IsValidUUID(convID) {
		return nil, &ValidationError{Field: "id", Reason: "must be a valid UUID"}
	}
	_, err := s.queries.GetConversationMember(ctx, dbstore.GetConversationMemberParams{ConversationID: convID, UserID: callerID})
	if errors.Is(err, pgx.ErrNoRows) {
		return nil, ErrNotFound
	}
	if err != nil {
		return nil, fmt.Errorf("verify membership: %w", err)
	}
	rows, err := s.queries.ListConversationDevices(ctx, convID)
	if err != nil {
		return nil, fmt.Errorf("list devices: %w", err)
	}
	out := make([]Device, 0, len(rows))
	for _, r := range rows {
		out = append(out, deviceFromRow(r))
	}
	return out, nil
}

func deviceFromRow(r dbstore.Device) Device {
	return Device{
		ID: r.ID, UserID: r.UserID,
		IdentityKey: b64.EncodeToString(r.IdentityKey),
		EncKey:      b64.EncodeToString(r.EncKey),
		EncKeyID:    r.EncKeyID,
		EncKeySig:   b64.EncodeToString(r.EncKeySig),
	}
}

// DeleteDevice removes one of the caller's own devices, for example on sign
// out, so nobody encrypts to it any more.
func (s *Service) DeleteDevice(ctx context.Context, callerID, deviceID string) error {
	if !IsValidUUID(deviceID) {
		return &ValidationError{Field: "id", Reason: "must be a valid UUID"}
	}
	n, err := s.queries.DeleteOwnDevice(ctx, dbstore.DeleteOwnDeviceParams{ID: deviceID, UserID: callerID})
	if err != nil {
		return fmt.Errorf("delete device: %w", err)
	}
	if n == 0 {
		return ErrNotFound
	}
	return nil
}
