package messaging_test

import (
	"context"
	"crypto/ed25519"
	"crypto/rand"
	"encoding/base64"
	"encoding/binary"
	"errors"
	"strings"
	"testing"

	"github.com/Cholan-kinnera/holoraa/backend/internal/messaging"
	"github.com/Cholan-kinnera/holoraa/backend/internal/testdb"
)

var b64 = base64.RawURLEncoding

// signedKeys builds a device bundle the way the browser does.
func signedKeys(t *testing.T, priv ed25519.PrivateKey, keyID int32) messaging.DeviceKeys {
	t.Helper()
	enc := make([]byte, 32)
	if _, err := rand.Read(enc); err != nil {
		t.Fatal(err)
	}
	msg := append([]byte("holoraa/e2e/v1/enc-key"), binary.BigEndian.AppendUint32(nil, uint32(keyID))...)
	msg = append(msg, enc...)
	return messaging.DeviceKeys{
		IdentityKey: b64.EncodeToString(priv.Public().(ed25519.PublicKey)),
		EncKey:      b64.EncodeToString(enc),
		EncKeyID:    keyID,
		EncKeySig:   b64.EncodeToString(ed25519.Sign(priv, msg)),
	}
}

func newIdentity(t *testing.T) ed25519.PrivateKey {
	t.Helper()
	_, priv, err := ed25519.GenerateKey(rand.Reader)
	if err != nil {
		t.Fatal(err)
	}
	return priv
}

func TestPublishDeviceVerifiesRotatesAndEvicts(t *testing.T) {
	pool := testdb.Pool(t)
	svc := messaging.NewService(pool)
	ctx := context.Background()
	ana := createTestUser(t, pool, "ana_dev")

	id := newIdentity(t)
	first, err := svc.PublishDevice(ctx, ana, signedKeys(t, id, 1))
	if err != nil {
		t.Fatalf("publish: %v", err)
	}

	// A bundle signed by a different identity, or tampered, is refused.
	forged := signedKeys(t, newIdentity(t), 2)
	forged.IdentityKey = first.IdentityKey
	var ve *messaging.ValidationError
	if _, err := svc.PublishDevice(ctx, ana, forged); !errors.As(err, &ve) {
		t.Fatalf("forged signature: want ValidationError, got %v", err)
	}
	short := signedKeys(t, id, 2)
	short.EncKey = b64.EncodeToString(make([]byte, 31))
	if _, err := svc.PublishDevice(ctx, ana, short); !errors.As(err, &ve) {
		t.Fatalf("short key: want ValidationError, got %v", err)
	}

	// Rotation moves forward only; an old key ID cannot roll it back.
	newer := signedKeys(t, id, 2)
	rotated, err := svc.PublishDevice(ctx, ana, newer)
	if err != nil || rotated.ID != first.ID || rotated.EncKey != newer.EncKey || rotated.EncKeyID != 2 {
		t.Fatalf("rotate: %+v, %v", rotated, err)
	}
	stale, err := svc.PublishDevice(ctx, ana, signedKeys(t, id, 1))
	if err != nil || stale.EncKey != newer.EncKey || stale.EncKeyID != 2 {
		t.Fatalf("rollback must be ignored: %+v, %v", stale, err)
	}

	// An eleventh device evicts the least recently seen one.
	for i := 0; i < 10; i++ {
		if _, err := svc.PublishDevice(ctx, ana, signedKeys(t, newIdentity(t), 1)); err != nil {
			t.Fatalf("device %d: %v", i, err)
		}
	}
	var n int
	if err := pool.QueryRow(ctx, `SELECT count(*) FROM devices WHERE user_id = $1`, ana).Scan(&n); err != nil {
		t.Fatal(err)
	}
	if n != 10 {
		t.Fatalf("want 10 devices kept, got %d", n)
	}

	// Only the owner can remove a device.
	ben := createTestUser(t, pool, "ben_dev")
	fresh, err := svc.PublishDevice(ctx, ana, signedKeys(t, newIdentity(t), 1))
	if err != nil {
		t.Fatal(err)
	}
	if err := svc.DeleteDevice(ctx, ben, fresh.ID); !errors.Is(err, messaging.ErrNotFound) {
		t.Fatalf("other user delete: want ErrNotFound, got %v", err)
	}
	if err := svc.DeleteDevice(ctx, ana, fresh.ID); err != nil {
		t.Fatalf("owner delete: %v", err)
	}
	if err := svc.DeleteDevice(ctx, ana, fresh.ID); !errors.Is(err, messaging.ErrNotFound) {
		t.Fatalf("second delete: want ErrNotFound, got %v", err)
	}
}

func TestConversationDevicesOnlyForMembers(t *testing.T) {
	pool := testdb.Pool(t)
	svc := messaging.NewService(pool)
	ctx := context.Background()
	ana := createTestUser(t, pool, "ana_cdev")
	ben := createTestUser(t, pool, "ben_cdev")
	eve := createTestUser(t, pool, "eve_cdev")
	for _, u := range []string{ana, ben, eve} {
		if _, err := svc.PublishDevice(ctx, u, signedKeys(t, newIdentity(t), 1)); err != nil {
			t.Fatal(err)
		}
	}
	conv, _, err := svc.GetOrCreateDirectConversation(ctx, ana, "ben_cdev")
	if err != nil {
		t.Fatal(err)
	}
	devs, err := svc.ConversationDevices(ctx, ben, conv.ID)
	if err != nil {
		t.Fatalf("member: %v", err)
	}
	if len(devs) != 2 {
		t.Fatalf("want both members' devices, got %d", len(devs))
	}
	for _, d := range devs {
		if d.UserID == eve {
			t.Fatal("an outsider's device leaked into the list")
		}
	}
	if _, err := svc.ConversationDevices(ctx, eve, conv.ID); !errors.Is(err, messaging.ErrNotFound) {
		t.Fatalf("outsider: want ErrNotFound, got %v", err)
	}
}

func TestIsEnvelope(t *testing.T) {
	for in, want := range map[string]bool{
		"e2e1.abc.DEF-_": true,
		"e2e1.x":         true,
		"e2e1.":          false,
		"hello":          false,
		"e2e1.has space": false,
		"e2e1.<script>":  false,
		"E2E1.abc":       false,
	} {
		if got := messaging.IsEnvelope(in); got != want {
			t.Errorf("IsEnvelope(%q) = %v, want %v", in, got, want)
		}
	}
	if messaging.IsEnvelope("e2e1." + strings.Repeat("a", messaging.MaxEnvelopeChars)) {
		t.Error("an envelope over the size limit was accepted")
	}
}
