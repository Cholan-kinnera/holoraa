package messaging_test

import (
	"context"
	"errors"
	"testing"

	"github.com/Cholan-kinnera/holoraa/backend/internal/messaging"
	"github.com/Cholan-kinnera/holoraa/backend/internal/testdb"
)

func TestKeptMessages(t *testing.T) {
	pool := testdb.Pool(t)
	svc := messaging.NewService(pool)
	ctx := context.Background()
	alice := createTestUser(t, pool, "alice_kept")
	bob := createTestUser(t, pool, "bob_kept")
	eve := createTestUser(t, pool, "eve_kept")
	followUser(t, pool, alice, bob)
	followUser(t, pool, bob, alice)
	conv, _, err := svc.GetOrCreateDirectConversation(ctx, alice, "bob_kept")
	if err != nil {
		t.Fatal(err)
	}
	send := func() messaging.Message {
		t.Helper()
		m, err := svc.SendMessage(ctx, alice, conv.ID, messaging.NewUUID(), "e2e1.moment")
		if err != nil {
			t.Fatal(err)
		}
		return m
	}
	kept := func(userID string, want int) {
		t.Helper()
		list, err := svc.Kept(ctx, userID, conv.ID)
		if err != nil || len(list) != want {
			t.Fatalf("kept: %d, %v, want %d", len(list), err, want)
		}
	}
	msg, other := send(), send()

	if err := svc.Keep(ctx, eve, conv.ID, msg.ID); !errors.Is(err, messaging.ErrNotFound) {
		t.Fatalf("outsider keep: %v", err)
	}
	if _, err := svc.Kept(ctx, eve, conv.ID); !errors.Is(err, messaging.ErrNotFound) {
		t.Fatalf("outsider list: %v", err)
	}
	for _, user := range []string{bob, alice} { // the second keep changes nothing
		if err := svc.Keep(ctx, user, conv.ID, msg.ID); err != nil {
			t.Fatal(err)
		}
	}
	if err := svc.Keep(ctx, alice, conv.ID, other.ID); err != nil {
		t.Fatal(err)
	}
	kept(alice, 2)
	kept(bob, 2)

	if err := svc.Unkeep(ctx, eve, conv.ID, msg.ID); !errors.Is(err, messaging.ErrNotFound) {
		t.Fatalf("outsider unkeep: %v", err)
	}
	if err := svc.Unkeep(ctx, bob, conv.ID, msg.ID); err != nil { // either of them
		t.Fatal(err)
	}
	kept(alice, 1)
	if err := svc.DeleteMessage(ctx, alice, conv.ID, other.ID); err != nil {
		t.Fatal(err)
	}
	kept(bob, 0)
	if err := svc.Keep(ctx, alice, conv.ID, other.ID); !errors.Is(err, messaging.ErrNotFound) {
		t.Fatalf("keep deleted: %v", err)
	}

	if _, err := pool.Exec(ctx, "UPDATE messages SET temporary = true WHERE id = $1", msg.ID); err != nil {
		t.Fatal(err)
	}
	if err := svc.Keep(ctx, alice, conv.ID, msg.ID); !errors.Is(err, messaging.ErrNotFound) {
		t.Fatalf("keep temporary: %v", err)
	}
	last := send()
	if err := svc.Keep(ctx, alice, conv.ID, last.ID); err != nil {
		t.Fatal(err)
	}
	if err := svc.BlockUser(ctx, bob, "alice_kept"); err != nil {
		t.Fatal(err)
	}
	if err := svc.Keep(ctx, alice, conv.ID, last.ID); !errors.Is(err, messaging.ErrNotFound) {
		t.Fatalf("keep while blocked: %v", err)
	}
	// Alice is the blocked one: she cannot take things off Bob's page, he can.
	if err := svc.Unkeep(ctx, alice, conv.ID, last.ID); !errors.Is(err, messaging.ErrNotFound) {
		t.Fatalf("unkeep while blocked: %v", err)
	}
	if err := svc.Unkeep(ctx, bob, conv.ID, last.ID); err != nil {
		t.Fatal(err)
	}
}
