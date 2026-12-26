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

func TestTempChatDeletesOnLeave(t *testing.T) {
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
	send := func() {
		t.Helper()
		if _, err := msgSvc.SendMessage(ctx, alice, conv.ID, messaging.NewUUID(), "hello"); err != nil {
			t.Fatal(err)
		}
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

	// Going back deletes at once, even unread by the other.
	chat(a, "chat.enter")
	send()
	waitFor(2)
	chat(a, "chat.leave")
	waitFor(1)

	// A stranger naming the chat changes nothing.
	send()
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
	send()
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
	send()
	waitFor(2)
	closed := time.Now()
	_ = b3.Close(websocket.StatusGoingAway, "")
	waitFor(1)
	if time.Since(closed) >= grace {
		t.Fatal("closing the tab waited for the grace period")
	}

	// A tab that reconnects in the background still counts as away.
	b4 := connect(bob)
	writeFrame(t, b4, "presence.set", map[string]bool{"away": true})
	chat(b4, "chat.enter")
	send()
	waitFor(1)
	_ = b4.CloseNow()

	// A message that lands after its sender left goes too.
	msgSvc.SetRealtimeHooks(nil, hub)
	send()
	waitFor(1)
	msgSvc.SetRealtimeHooks(nil, nil)

	// Sent from a screen that showed temp chat on, just after it was switched off.
	if err := msgSvc.SetTemporary(ctx, bob, conv.ID, false); err != nil {
		t.Fatal(err)
	}
	late, err := msgSvc.SendMessage(ctx, alice, conv.ID, messaging.NewUUID(), "private", true)
	if err != nil || !late.Temporary {
		t.Fatalf("message sent as temporary was stored for good: %v", err)
	}
	if err := msgSvc.SetTemporary(ctx, bob, conv.ID, true); err != nil {
		t.Fatal(err)
	}

	// A restart clears what is left.
	send()
	if err := msgSvc.PurgeAllTemporary(ctx); err != nil {
		t.Fatal(err)
	}
	waitFor(1)
}
