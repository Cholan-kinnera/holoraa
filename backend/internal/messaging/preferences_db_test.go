package messaging_test

import (
	"context"
	"errors"
	"testing"

	"github.com/Cholan-kinnera/holoraa/backend/internal/messaging"
	"github.com/Cholan-kinnera/holoraa/backend/internal/testdb"
)

func TestConversationPreferencesAndPeerProgress(t *testing.T) {
	pool := testdb.Pool(t)
	svc := messaging.NewService(pool)
	ctx := context.Background()

	alice := createTestUser(t, pool, "alice_prefs")
	bob := createTestUser(t, pool, "bob_prefs")
	eve := createTestUser(t, pool, "eve_prefs")
	followUser(t, pool, alice, bob)
	followUser(t, pool, bob, alice)
	conv, _, err := svc.GetOrCreateDirectConversation(ctx, alice, "bob_prefs")
	if err != nil {
		t.Fatal(err)
	}

	// view checks that get and list agree, and returns what userID sees.
	view := func(userID string) messaging.Conversation {
		t.Helper()
		got, err := svc.GetConversation(ctx, userID, conv.ID)
		if err != nil {
			t.Fatal(err)
		}
		list, err := svc.ListConversations(ctx, userID)
		if err != nil || len(list) != 1 {
			t.Fatalf("list: %v %d", err, len(list))
		}
		if l := list[0]; l.Pinned != got.Pinned || l.Muted != got.Muted {
			t.Fatalf("list %+v differs from get %+v", l, got)
		}
		return list[0]
	}
	// ticks checks what the list shows beside userID's chat.
	ticks := func(userID string, delivered, read bool) {
		t.Helper()
		m := view(userID).LastMessage
		if m == nil || (m.DeliveredAt != nil) != delivered || (m.ReadAt != nil) != read {
			t.Fatalf("last message %+v, want delivered=%v read=%v", m, delivered, read)
		}
	}
	yes, no := true, false

	if err := svc.SetPreferences(ctx, eve, conv.ID, &yes, &yes); !errors.Is(err, messaging.ErrNotFound) {
		t.Fatalf("non-member: %v", err)
	}
	if err := svc.SetPreferences(ctx, alice, conv.ID, &yes, nil); err != nil {
		t.Fatal(err)
	}
	if err := svc.SetPreferences(ctx, bob, conv.ID, nil, &yes); err != nil {
		t.Fatal(err)
	}
	if a, b := view(alice), view(bob); !a.Pinned || a.Muted || b.Pinned || !b.Muted {
		t.Fatalf("preferences: alice %v/%v, bob %v/%v", a.Pinned, a.Muted, b.Pinned, b.Muted)
	}

	// Each field changes on its own, so two devices cannot undo each other.
	if err := svc.SetPreferences(ctx, alice, conv.ID, nil, &no); err != nil || !view(alice).Pinned {
		t.Fatalf("muting lost the pin: %v", err)
	}

	msg, err := svc.SendMessage(ctx, alice, conv.ID, messaging.NewUUID(), "e2e1.hello")
	if err != nil {
		t.Fatal(err)
	}
	ticks(alice, false, false)
	if err := svc.MarkDelivered(ctx, bob, conv.ID, msg.ID); err != nil {
		t.Fatal(err)
	}
	ticks(alice, true, false)
	if err := svc.MarkRead(ctx, bob, conv.ID, msg.ID); err != nil {
		t.Fatal(err)
	}
	ticks(alice, true, true)

	// A later change of settings or a block never turns a tick backwards.
	if _, err := svc.UpdateSettings(ctx, bob, false); err != nil {
		t.Fatal(err)
	}
	ticks(alice, true, true)
	if err := svc.BlockUser(ctx, bob, "alice_prefs"); err != nil {
		t.Fatal(err)
	}
	ticks(alice, true, true)
}
