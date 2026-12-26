package realtime_test

import (
	"context"
	"io"
	"log/slog"
	"testing"
	"time"

	"github.com/coder/websocket"

	"github.com/Cholan-kinnera/holoraa/backend/internal/messaging"
	"github.com/Cholan-kinnera/holoraa/backend/internal/realtime"
	"github.com/Cholan-kinnera/holoraa/backend/internal/testdb"
)

func TestTempChatDeletesSeenOnLeave(t *testing.T) {
	pool := testdb.Pool(t)
	ctx := context.Background()
	msgSvc := messaging.NewService(pool)
	tickets := realtime.NewTicketService(pool)
	const grace = 400 * time.Millisecond
	hub := realtime.NewHub(pool, msgSvc, slog.New(slog.NewTextHandler(io.Discard, nil)), realtime.HubConfig{ChatGrace: grace})
	defer hub.Close()
	srv := startTestWSServer(t, pool, hub, tickets)

	alice := createUser(t, pool, "temp_alice")
	bob := createUser(t, pool, "temp_bob")
	mallory := createUser(t, pool, "temp_mallory")
	makeMutual(t, pool, alice, bob)
	conv, _, err := msgSvc.GetOrCreateDirectConversation(ctx, alice, "temp_bob")
	if err != nil {
		t.Fatal(err)
	}
	connect := func(user string) *websocket.Conn {
		t.Helper()
		tok, _, err := tickets.Issue(ctx, user, createSession(t, pool, user))
		if err != nil {
			t.Fatal(err)
		}
		conn := dialWSWithTicket(t, srv, tok)
		ch, _ := startReader(t, conn)
		nextFrameOfType(t, ch, "connection.ready", 3*time.Second)
		return conn
	}
	var last string
	send := func() {
		t.Helper()
		m, err := msgSvc.SendMessage(ctx, alice, conv.ID, messaging.NewUUID(), "hello")
		if err != nil {
			t.Fatal(err)
		}
		last = m.ID
	}
	read := func() {
		t.Helper()
		if err := msgSvc.MarkRead(ctx, bob, conv.ID, last); err != nil {
			t.Fatal(err)
		}
	}
	// seen sends a message that bob reads at once.
	seen := func() {
		t.Helper()
		send()
		read()
	}
	count := func() (n int) {
		t.Helper()
		if err := pool.QueryRow(ctx, "SELECT count(*) FROM messages").Scan(&n); err != nil {
			t.Fatal(err)
		}
		return n
	}
	waitFor := func(want int) {
		t.Helper()
		for deadline := time.Now().Add(5 * time.Second); count() != want; time.Sleep(20 * time.Millisecond) {
			if time.Now().After(deadline) {
				t.Fatalf("messages: %d, want %d", count(), want)
			}
		}
	}
	// stays waits past the grace period and checks nothing was deleted.
	stays := func(want int) {
		t.Helper()
		time.Sleep(3 * grace)
		if got := count(); got != want {
			t.Fatalf("messages: %d, want %d", got, want)
		}
	}
	chat := func(conn *websocket.Conn, typ string) {
		writeFrame(t, conn, typ, map[string]string{"conversationId": conv.ID})
	}

	send() // before temp chat: must survive everything below
	if err := msgSvc.SetTemporary(ctx, mallory, conv.ID, true); err == nil {
		t.Fatal("a stranger switched temp chat on")
	}
	if err := msgSvc.SetTemporary(ctx, alice, conv.ID, true); err != nil {
		t.Fatal(err)
	}
	a, b := connect(alice), connect(bob)

	// Read receipts off: the private read marker still counts.
	if _, err := pool.Exec(ctx, "INSERT INTO user_settings (user_id, read_receipts_enabled) VALUES ($1, false) ON CONFLICT (user_id) DO UPDATE SET read_receipts_enabled = false", bob); err != nil {
		t.Fatal(err)
	}

	// An unseen message waits, whoever leaves.
	chat(a, "chat.enter")
	send()
	chat(a, "chat.leave")
	chat(b, "chat.enter")
	chat(b, "chat.leave")
	stays(2)

	// Once seen, going back deletes it at once.
	read()
	chat(a, "chat.enter")
	chat(a, "chat.leave")
	waitFor(1)

	// A stranger naming the chat changes nothing.
	seen()
	m := connect(mallory)
	chat(m, "chat.enter")
	chat(m, "chat.leave")
	stays(2)

	// Hiding the app and coming back in time keeps the messages.
	chat(b, "chat.enter")
	writeFrame(t, b, "presence.set", map[string]bool{"away": true})
	time.Sleep(grace / 4)
	writeFrame(t, b, "presence.set", map[string]bool{"away": false})
	stays(2)

	// Staying away does not.
	writeFrame(t, b, "presence.set", map[string]bool{"away": true})
	waitFor(1)

	// A dropped connection gets the same grace, and reconnecting keeps them.
	writeFrame(t, b, "presence.set", map[string]bool{"away": false})
	seen()
	_ = b.CloseNow()
	time.Sleep(grace / 4)
	b2 := connect(bob)
	chat(b2, "chat.enter")
	stays(2)
	_ = b2.CloseNow()
	waitFor(1)

	// Closing or reloading the tab counts at once.
	b3 := connect(bob)
	chat(b3, "chat.enter")
	seen()
	waitFor(2)
	closed := time.Now()
	_ = b3.Close(websocket.StatusGoingAway, "")
	waitFor(1)
	if time.Since(closed) >= grace {
		t.Fatal("closing the tab waited for the grace period")
	}

	// A read that lands after its reader left still counts.
	msgSvc.SetRealtimeHooks(nil, hub)
	seen()
	waitFor(1)
	msgSvc.SetRealtimeHooks(nil, nil)

	// Switching temp chat off deletes what was seen and keeps what was not.
	seen()
	send()
	if err := msgSvc.SetTemporary(ctx, bob, conv.ID, false); err != nil {
		t.Fatal(err)
	}
	waitFor(2)

	// Sent from a screen that showed temp chat on, just after it was switched off.
	late, err := msgSvc.SendMessage(ctx, alice, conv.ID, messaging.NewUUID(), "private", true)
	if err != nil || !late.Temporary {
		t.Fatalf("message sent as temporary was stored for good: %v", err)
	}
	last = late.ID
	if err := msgSvc.SetTemporary(ctx, bob, conv.ID, true); err != nil {
		t.Fatal(err)
	}

	// A restart deletes the seen ones; a sweep alone does not.
	read()
	if err := msgSvc.PurgeStaleTemporary(ctx, false); err != nil {
		t.Fatal(err)
	}
	waitFor(3)
	send()
	if err := msgSvc.PurgeStaleTemporary(ctx, true); err != nil {
		t.Fatal(err)
	}
	waitFor(2)

	// Replying does not count as seeing what the screen never showed.
	send()
	if _, err := msgSvc.SendMessage(ctx, bob, conv.ID, messaging.NewUUID(), "crossed in flight"); err != nil {
		t.Fatal(err)
	}
	if err := msgSvc.PurgeTemporary(ctx, bob, conv.ID); err != nil {
		t.Fatal(err)
	}
	waitFor(4)

	// Never seen: gone after 24 hours.
	if _, err := pool.Exec(ctx, "UPDATE messages SET created_at = now() - interval '25 hours' WHERE temporary"); err != nil {
		t.Fatal(err)
	}
	if err := msgSvc.PurgeStaleTemporary(ctx, false); err != nil {
		t.Fatal(err)
	}
	waitFor(1)
}
