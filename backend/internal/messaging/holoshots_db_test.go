package messaging_test

import (
	"context"
	"errors"
	"net/http/httptest"
	"strings"
	"sync"
	"testing"

	"github.com/Cholan-kinnera/holoraa/backend/internal/messaging"
	"github.com/Cholan-kinnera/holoraa/backend/internal/objectstore"
	"github.com/Cholan-kinnera/holoraa/backend/internal/testdb"
)

func TestHoloshots(t *testing.T) {
	pool := testdb.Pool(t)
	svc := messaging.NewService(pool)
	ctx := context.Background()
	store := &bucket{objs: map[string][]byte{}}
	srv := httptest.NewServer(store)
	defer srv.Close()
	svc.SetFileStore(objectstore.New(srv.URL, "files", "id", "secret"))

	alice := createTestUser(t, pool, "alice_shots")
	bob := createTestUser(t, pool, "bob_shots")
	eve := createTestUser(t, pool, "eve_shots")
	followUser(t, pool, alice, bob)
	followUser(t, pool, bob, alice)
	conv, _, err := svc.GetOrCreateDirectConversation(ctx, alice, "bob_shots")
	if err != nil {
		t.Fatal(err)
	}

	const secret = "e2e1.secret"
	must := func(err error) {
		t.Helper()
		if err != nil {
			t.Fatal(err)
		}
	}
	exec := func(sql string, args ...any) {
		t.Helper()
		_, err := pool.Exec(ctx, sql, args...)
		must(err)
	}
	count := func(want int, sql string, args ...any) {
		t.Helper()
		var n int
		must(pool.QueryRow(ctx, sql, args...).Scan(&n))
		if n != want {
			t.Fatalf("%s: %d, want %d", sql, n, want)
		}
	}
	// An uploaded file, sent by Alice.
	send := func(viewOnce bool) (messaging.Message, string) {
		t.Helper()
		id := messaging.NewUUID()
		_, err := svc.CreateFile(ctx, alice, conv.ID, id, 100)
		must(err)
		store.mu.Lock()
		store.objs[id] = make([]byte, 100)
		store.mu.Unlock()
		m, err := svc.SendFileMessage(ctx, alice, conv.ID, id, secret, id, false, viewOnce)
		must(err)
		if m.ViewOnce != viewOnce {
			t.Fatalf("viewOnce = %v", m.ViewOnce)
		}
		return m, id
	}
	refused := func(what, userID, messageID string) {
		t.Helper()
		if link, err := svc.OpenHoloshot(ctx, userID, conv.ID, messageID); !errors.Is(err, messaging.ErrNotFound) || link != "" {
			t.Fatalf("%s: %q, %v", what, link, err)
		}
	}
	noLink := func(fileID string) {
		t.Helper()
		for _, user := range []string{alice, bob, eve} {
			if _, err := svc.FileLink(ctx, user, fileID); !errors.Is(err, messaging.ErrNotFound) {
				t.Fatalf("ordinary link: %v", err)
			}
		}
	}

	var invalid *messaging.ValidationError
	if _, err := svc.SendFileMessage(ctx, alice, conv.ID, messaging.NewUUID(), secret, "", false, true); !errors.As(err, &invalid) {
		t.Fatalf("without a file: %v", err)
	}

	plain, plainFile := send(false)
	shot, file := send(true)
	noLink(file)
	refused("sender", alice, shot.ID)
	refused("outsider", eve, shot.ID)
	refused("ordinary photo", bob, plain.ID)
	if err := svc.Keep(ctx, bob, conv.ID, shot.ID); !errors.Is(err, messaging.ErrNotFound) {
		t.Fatalf("keep: %v", err)
	}
	for _, by := range [][2]string{{alice, "bob_shots"}, {bob, "alice_shots"}} {
		must(svc.BlockUser(ctx, by[0], by[1]))
		refused("blocked", bob, shot.ID)
		must(svc.UnblockUser(ctx, by[0], by[1]))
	}

	// A preview of it waits in the outbox, and the upload was long ago.
	exec(`INSERT INTO outbox_events (event_type, conversation_id, payload, target_user_ids)
		VALUES ('conversation.updated', $1, jsonb_build_object('payload', jsonb_build_object('lastMessage',
			jsonb_build_object('id', $2::text, 'content', $3::text))), '{}')`, conv.ID, shot.ID, secret)
	exec("UPDATE files SET created_at = now() - interval '1 day' WHERE id = $1", file)

	// Many at once: one link.
	var wg sync.WaitGroup
	start := make(chan struct{})
	links, errs := make([]string, 12), make([]error, 12)
	for i := range links {
		wg.Go(func() {
			<-start
			links[i], errs[i] = svc.OpenHoloshot(ctx, bob, conv.ID, shot.ID)
		})
	}
	close(start)
	wg.Wait()
	opened := 0
	for i, err := range errs {
		switch {
		case err == nil && strings.Contains(links[i], file):
			opened++
		case !errors.Is(err, messaging.ErrNotFound) || links[i] != "":
			t.Fatalf("race: %q, %v", links[i], err)
		}
	}
	if opened != 1 {
		t.Fatalf("%d links, want 1", opened)
	}
	refused("second open", bob, shot.ID)
	noLink(file)

	// Nothing of it is left, for either of them.
	gone := func(what, content string, viewOnce, isOpened bool) {
		t.Helper()
		if content != messaging.GoneContent || !viewOnce || !isOpened {
			t.Fatalf("%s: %q, viewOnce %v, opened %v", what, content, viewOnce, isOpened)
		}
	}
	for _, user := range []string{alice, bob} {
		for _, after := range []string{"", plain.ID} { // history, then catch-up
			page, err := svc.ListMessages(ctx, user, conv.ID, "", after, 50)
			must(err)
			found := false
			for _, m := range page.Messages {
				if m.ID == shot.ID {
					found = true
					gone("history", m.Content, m.ViewOnce, m.OpenedAt != nil)
				}
				if m.ID == plain.ID && (m.Content != secret || m.ViewOnce || m.OpenedAt != nil) {
					t.Fatalf("ordinary message changed: %+v", m)
				}
			}
			if !found {
				t.Fatal("the line that says it was sent is missing")
			}
		}
		c, err := svc.GetConversation(ctx, user, conv.ID)
		must(err)
		gone("chat", c.LastMessage.Content, c.LastMessage.ViewOnce, c.LastMessage.OpenedAt != nil)
		list, err := svc.ListConversations(ctx, user)
		must(err)
		gone("chat list", list[0].LastMessage.Content, list[0].LastMessage.ViewOnce, list[0].LastMessage.OpenedAt != nil)
	}
	again, err := svc.SendFileMessage(ctx, alice, conv.ID, file, secret, file, false, true)
	must(err)
	gone("repeated send", again.Content, again.ViewOnce, again.OpenedAt != nil)
	count(0, `SELECT count(*) FROM outbox_events WHERE payload::text LIKE '%' || $1 || '%' AND payload::text LIKE '%' || $2 || '%'`, secret, shot.ID)
	count(1, `SELECT count(*) FROM outbox_events WHERE event_type = 'message.opened'
		AND payload -> 'payload' ->> 'messageId' = $1 AND target_user_ids @> $2::uuid[]`, shot.ID, []string{alice, bob})
	if err := svc.Keep(ctx, alice, conv.ID, shot.ID); !errors.Is(err, messaging.ErrNotFound) {
		t.Fatalf("keep opened: %v", err)
	}

	// The file outlives its read link, and no longer.
	must(svc.SweepFiles(ctx))
	if !store.has(file) {
		t.Fatal("deleted while its read link works")
	}
	exec("UPDATE files SET created_at = now() - interval '11 minutes' WHERE id = $1", file)
	must(svc.SweepFiles(ctx))
	if store.has(file) || !store.has(plainFile) {
		t.Fatal("the opened file should be gone and the ordinary one stay")
	}
	if _, err := svc.FileLink(ctx, bob, plainFile); err != nil {
		t.Fatalf("ordinary photo: %v", err)
	}

	// 7 days, also when the sweep is late.
	late, lateFile := send(true)
	fresh, freshFile := send(true)
	age := func(messageID, fileID, by string) {
		t.Helper()
		exec("UPDATE messages SET created_at = now() - $2::text::interval WHERE id = $1", messageID, by)
		exec("UPDATE files SET created_at = now() - $2::text::interval WHERE id = $1", fileID, by)
	}
	age(late.ID, lateFile, "7 days 1 minute")
	age(fresh.ID, freshFile, "6 days 23 hours")
	age(plain.ID, plainFile, "8 days")
	refused("expired", bob, late.ID)
	must(svc.SweepFiles(ctx))
	if store.has(lateFile) || !store.has(freshFile) || !store.has(plainFile) {
		t.Fatal("only the expired Holoshot should be gone")
	}
	count(1, "SELECT count(*) FROM messages WHERE id = $1 AND content = $2 AND opened_at IS NULL", late.ID, messaging.GoneContent)
	if _, err := svc.OpenHoloshot(ctx, bob, conv.ID, fresh.ID); err != nil {
		t.Fatalf("still in time: %v", err)
	}

	// Deleted by its sender before it was opened.
	dropped, _ := send(true)
	must(svc.DeleteMessage(ctx, alice, conv.ID, dropped.ID))
	refused("deleted", bob, dropped.ID)

	// If the file is already gone, nothing is marked opened.
	lost, lostFile := send(true)
	exec("UPDATE files SET message_id = NULL WHERE id = $1", lostFile)
	refused("no file", bob, lost.ID)
	count(1, "SELECT count(*) FROM messages WHERE id = $1 AND content = $2 AND opened_at IS NULL", lost.ID, secret)
}

func TestHoloshotsRefusedInGroups(t *testing.T) {
	g := newGroupTest(t)
	store := &bucket{objs: map[string][]byte{}}
	srv := httptest.NewServer(store)
	defer srv.Close()
	g.svc.SetFileStore(objectstore.New(srv.URL, "files", "id", "secret"))
	ctx := context.Background()
	ann := g.person("ann_shots")
	ben := g.person("ben_shots", ann)
	g.must(g.publish(ann, admin(ann), member(ben)))

	id := messaging.NewUUID()
	_, err := g.svc.CreateFile(ctx, ann, g.id, id, 100)
	g.must(err)
	store.mu.Lock()
	store.objs[id] = make([]byte, 100)
	store.mu.Unlock()
	_, err = g.svc.SendFileMessage(ctx, ann, g.id, id, groupEnvelope, id, false, true)
	g.invalid(err)
	m, err := g.svc.SendFileMessage(ctx, ann, g.id, id, groupEnvelope, id, false, false)
	g.must(err)
	_, err = g.svc.OpenHoloshot(ctx, ben, g.id, m.ID)
	g.wants(messaging.ErrNotFound, err)
}
