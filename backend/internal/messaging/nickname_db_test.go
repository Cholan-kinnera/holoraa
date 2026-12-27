package messaging_test

import (
	"context"
	"errors"
	"strings"
	"testing"

	"github.com/Cholan-kinnera/holoraa/backend/internal/messaging"
	"github.com/Cholan-kinnera/holoraa/backend/internal/testdb"
)

func TestNicknamesAreSharedAndGuarded(t *testing.T) {
	pool := testdb.Pool(t)
	svc := messaging.NewService(pool)
	ctx := context.Background()
	alice := createTestUser(t, pool, "alice_nick")
	bob := createTestUser(t, pool, "bob_nick")
	eve := createTestUser(t, pool, "eve_nick")
	followUser(t, pool, alice, bob)
	followUser(t, pool, bob, alice)
	conv, _, err := svc.GetOrCreateDirectConversation(ctx, alice, "bob_nick")
	if err != nil {
		t.Fatal(err)
	}
	want := func(user, nickname, mine string) {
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
			if c.Nickname != nickname || c.MyNickname != mine {
				t.Fatalf("nicknames %q/%q, want %q/%q", c.Nickname, c.MyNickname, nickname, mine)
			}
		}
	}
	set := func(user, nickname string) {
		t.Helper()
		if err := svc.SetNickname(ctx, user, conv.ID, nickname); err != nil {
			t.Fatal(err)
		}
	}

	// Each names the other, whichever side of the row they are on.
	set(alice, "  Benny  ")
	set(bob, strings.Repeat("é", 40))
	want(alice, "Benny", strings.Repeat("é", 40))
	want(bob, strings.Repeat("é", 40), "Benny")

	var invalid *messaging.ValidationError
	for _, bad := range []string{strings.Repeat("a", 41), "a\nb", "a\x00b", "\xff"} {
		if err := svc.SetNickname(ctx, alice, conv.ID, bad); !errors.As(err, &invalid) {
			t.Fatalf("nickname %q: %v", bad, err)
		}
	}
	if err := svc.SetNickname(ctx, eve, conv.ID, "Hi"); !errors.Is(err, messaging.ErrNotFound) {
		t.Fatalf("non-member: %v", err)
	}

	// Removing it says so, on the same line as the change moments before.
	set(alice, "")
	want(alice, "", strings.Repeat("é", 40))
	set(alice, "") // no change, no line
	notices, err := svc.Notices(ctx, bob, conv.ID)
	if err != nil {
		t.Fatal(err)
	}
	if len(notices) != 2 || notices[0].Kind != "nickname" || notices[0].UserID != alice || notices[0].Value != "" {
		t.Fatalf("notices: %+v", notices)
	}

	if _, err := pool.Exec(ctx, "INSERT INTO blocks (blocker_id, blocked_id) VALUES ($1, $2)", bob, alice); err != nil {
		t.Fatal(err)
	}
	if err := svc.SetNickname(ctx, alice, conv.ID, "Again"); !errors.Is(err, messaging.ErrNotFound) {
		t.Fatalf("blocked: %v", err)
	}
}
