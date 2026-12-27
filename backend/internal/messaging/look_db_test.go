package messaging_test

import (
	"context"
	"errors"
	"testing"

	"github.com/Cholan-kinnera/holoraa/backend/internal/messaging"
	"github.com/Cholan-kinnera/holoraa/backend/internal/testdb"
)

func TestChatLookIsSharedAndGuarded(t *testing.T) {
	pool := testdb.Pool(t)
	svc := messaging.NewService(pool)
	ctx := context.Background()
	alice := createTestUser(t, pool, "alice_look")
	bob := createTestUser(t, pool, "bob_look")
	eve := createTestUser(t, pool, "eve_look")
	followUser(t, pool, alice, bob)
	followUser(t, pool, bob, alice)
	conv, _, err := svc.GetOrCreateDirectConversation(ctx, alice, "bob_look")
	if err != nil {
		t.Fatal(err)
	}
	look := func(user, wantTheme, wantWallpaper string) {
		t.Helper()
		got, err := svc.GetConversation(ctx, user, conv.ID)
		if err != nil {
			t.Fatal(err)
		}
		list, err := svc.ListConversations(ctx, user)
		if err != nil || len(list) != 1 {
			t.Fatalf("list: %v %d", err, len(list))
		}
		for _, c := range []messaging.Conversation{got, list[0]} {
			if c.Theme != wantTheme || c.Wallpaper != wantWallpaper {
				t.Fatalf("look %q/%q, want %q/%q", c.Theme, c.Wallpaper, wantTheme, wantWallpaper)
			}
		}
	}

	look(alice, "default", "default")
	var invalid *messaging.ValidationError
	if err := svc.SetLook(ctx, alice, conv.ID, "neon", "default"); !errors.As(err, &invalid) {
		t.Fatalf("unknown theme: %v", err)
	}
	if err := svc.SetLook(ctx, alice, conv.ID, "ocean", ""); !errors.As(err, &invalid) {
		t.Fatalf("missing wallpaper: %v", err)
	}
	if err := svc.SetLook(ctx, eve, conv.ID, "ocean", "grid"); !errors.Is(err, messaging.ErrNotFound) {
		t.Fatalf("non-member: %v", err)
	}
	if err := svc.SetLook(ctx, bob, conv.ID, "ocean", "grid"); err != nil {
		t.Fatal(err)
	}
	look(alice, "ocean", "grid")
	look(bob, "ocean", "grid")

	var events int
	if err := pool.QueryRow(ctx, "SELECT count(*) FROM outbox_events WHERE event_type = 'look.updated'").Scan(&events); err != nil {
		t.Fatal(err)
	}
	if events != 1 {
		t.Fatalf("look events: %d", events)
	}

	// One line per kind of change; trying another theme updates the same line.
	notices := func(user string) []messaging.Notice {
		t.Helper()
		list, err := svc.Notices(ctx, user, conv.ID)
		if err != nil {
			t.Fatal(err)
		}
		return list
	}
	first := notices(alice)
	if len(first) != 2 || first[1].Kind != "theme" || first[1].Value != "ocean" || first[1].UserID != bob {
		t.Fatalf("notices: %+v", first)
	}
	if err := svc.SetLook(ctx, bob, conv.ID, "forest", "grid"); err != nil {
		t.Fatal(err)
	}
	again := notices(bob)
	if len(again) != 2 || again[0].ID != first[1].ID || again[0].Value != "forest" {
		t.Fatalf("after another try: %+v", again)
	}
	if err := svc.SetLook(ctx, alice, conv.ID, "rose", "grid"); err != nil {
		t.Fatal(err)
	}
	if got := notices(bob); len(got) != 3 || got[0].UserID != alice {
		t.Fatalf("the other person's change: %+v", got)
	}
	if _, err := svc.Notices(ctx, eve, conv.ID); !errors.Is(err, messaging.ErrNotFound) {
		t.Fatalf("notices for a non-member: %v", err)
	}
	// Old lines are trimmed, so the table cannot grow without end.
	if _, err := pool.Exec(ctx, `INSERT INTO chat_notices (conversation_id, actor_id, kind, value, created_at)
		SELECT $1, $2, 'theme', 'ocean', now() - interval '1 day' - n * interval '1 minute' FROM generate_series(1, 150) n`, conv.ID, bob); err != nil {
		t.Fatal(err)
	}
	if err := svc.SetLook(ctx, bob, conv.ID, "ocean", "grid"); err != nil {
		t.Fatal(err)
	}
	var kept int
	if err := pool.QueryRow(ctx, "SELECT count(*) FROM chat_notices").Scan(&kept); err != nil {
		t.Fatal(err)
	}
	if kept != 100 {
		t.Fatalf("notices kept: %d", kept)
	}

	if err := svc.BlockUser(ctx, bob, "alice_look"); err != nil {
		t.Fatal(err)
	}
	if err := svc.SetLook(ctx, alice, conv.ID, "rose", "plain"); !errors.Is(err, messaging.ErrNotFound) {
		t.Fatalf("after a block: %v", err)
	}
}
