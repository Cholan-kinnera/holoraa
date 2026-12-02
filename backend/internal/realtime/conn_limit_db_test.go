package realtime_test

import (
	"context"
	"errors"
	"io"
	"log/slog"
	"net/http/httptest"
	"strings"
	"sync"
	"sync/atomic"
	"testing"
	"time"

	"github.com/coder/websocket"
	"github.com/jackc/pgx/v5/pgxpool"

	"github.com/Cholan-kinnera/holoraa/backend/internal/messaging"
	"github.com/Cholan-kinnera/holoraa/backend/internal/realtime"
	"github.com/Cholan-kinnera/holoraa/backend/internal/testdb"
)

// P0.3 Slice F: the per-user WebSocket connection cap.

type capEnv struct {
	t       *testing.T
	pool    *pgxpool.Pool
	hub     *realtime.Hub
	tickets *realtime.TicketService
	srv     *httptest.Server
}

func newCapEnv(t *testing.T, cfg realtime.HubConfig) *capEnv {
	t.Helper()
	return newCapEnvWithLog(t, cfg, slog.New(slog.NewTextHandler(io.Discard, nil)))
}

func newCapEnvWithLog(t *testing.T, cfg realtime.HubConfig, log *slog.Logger) *capEnv {
	t.Helper()
	pool := testdb.Pool(t)
	hub := realtime.NewHub(pool, messaging.NewService(pool), log, cfg)
	t.Cleanup(hub.Close)
	tickets := realtime.NewTicketService(pool)
	return &capEnv{t: t, pool: pool, hub: hub, tickets: tickets, srv: startTestWSServer(t, pool, hub, tickets)}
}

func (e *capEnv) ticket(userID, sessionID string) string {
	e.t.Helper()
	tok, _, err := e.tickets.Issue(context.Background(), userID, sessionID)
	if err != nil {
		e.t.Fatalf("issue ticket: %v", err)
	}
	return tok
}

type capConn struct {
	conn   *websocket.Conn
	frames <-chan envFrame
	errs   <-chan error
}

// open dials with a fresh single-use ticket. The upgrade itself always succeeds for a valid
// ticket; a refusal because of the cap arrives afterwards as a close frame.
func (e *capEnv) open(userID, sessionID string) *capConn {
	e.t.Helper()
	conn := dialWSWithTicket(e.t, e.srv, e.ticket(userID, sessionID))
	frames, errs := startReader(e.t, conn)
	return &capConn{conn: conn, frames: frames, errs: errs}
}

func (c *capConn) ready(t *testing.T) {
	t.Helper()
	if f := nextFrame(t, c.frames, 3*time.Second); f.Type != "connection.ready" {
		t.Fatalf("expected connection.ready, got %s", f.Type)
	}
}

// refused waits for the close the cap sends: 1013 with the documented reason, and no frames first.
func (c *capConn) refused(t *testing.T) {
	t.Helper()
	select {
	case err := <-c.errs:
		var ce websocket.CloseError
		if !errors.As(err, &ce) || ce.Code != realtime.StatusConnectionLimit || ce.Reason != realtime.ConnectionLimitReason {
			t.Fatalf("expected close 1013 %q, got %v", realtime.ConnectionLimitReason, err)
		}
		if strings.Contains(strings.ToLower(ce.Reason), "session") {
			t.Fatalf("limit reason must not mention the session: %q", ce.Reason)
		}
	case f := <-c.frames:
		t.Fatalf("refused connection received a frame before closing: %+v", f)
	case <-time.After(3 * time.Second):
		t.Fatal("refused connection was not closed")
	}
	select {
	case f := <-c.frames:
		t.Fatalf("refused connection received a frame: %+v", f)
	default:
	}
}

func (c *capConn) alive(t *testing.T) {
	t.Helper()
	writeFrame(t, c.conn, "ping", map[string]interface{}{})
	_ = nextFrameOfType(t, c.frames, "pong", 3*time.Second)
}

func (e *capEnv) waitCount(userID string, want int) {
	e.t.Helper()
	deadline := time.Now().Add(3 * time.Second)
	for time.Now().Before(deadline) {
		if e.hub.UserConnectionCount(userID) == want {
			return
		}
		time.Sleep(10 * time.Millisecond)
	}
	e.t.Fatalf("user connection count = %d, want %d", e.hub.UserConnectionCount(userID), want)
}

func TestConnectionCapPerUserAndRelease(t *testing.T) {
	e := newCapEnv(t, realtime.HubConfig{MaxConnsPerUser: 3})
	alice := createUser(t, e.pool, "alice_cap")
	bob := createUser(t, e.pool, "bob_cap")
	s1, s2 := createSession(t, e.pool, alice), createSession(t, e.pool, alice)
	bobSess := createSession(t, e.pool, bob)

	// Alice fills her cap across two sibling sessions: two tabs on s1, one on s2.
	a1, a2, a3 := e.open(alice, s1), e.open(alice, s1), e.open(alice, s2)
	for _, c := range []*capConn{a1, a2, a3} {
		c.ready(t)
	}
	e.waitCount(alice, 3)

	// Her fourth is refused with the documented close, and nobody is evicted to make room.
	a4 := e.open(alice, s2)
	a4.refused(t)
	e.waitCount(alice, 3)
	for _, c := range []*capConn{a1, a2, a3} {
		c.alive(t)
	}

	// Another user has an independent limit.
	var bobs []*capConn
	for i := 0; i < 3; i++ {
		c := e.open(bob, bobSess)
		c.ready(t)
		bobs = append(bobs, c)
	}
	e.waitCount(bob, 3)
	e.open(bob, bobSess).refused(t)
	e.waitCount(alice, 3)

	// A clean disconnect frees exactly one slot.
	_ = a1.conn.Close(websocket.StatusNormalClosure, "bye")
	e.waitCount(alice, 2)
	a5 := e.open(alice, s2)
	a5.ready(t)
	e.waitCount(alice, 3)
	e.open(alice, s2).refused(t)

	// Session termination (logout) frees only that session's slots; the sibling session is untouched.
	e.hub.CloseSession(s1, realtime.StatusSessionEnded, "session ended")
	e.waitCount(alice, 2) // a2 was the last s1 connection (a1 left earlier)
	a3.alive(t)
	a5.alive(t)
	a6 := e.open(alice, s2)
	a6.ready(t)
	e.waitCount(alice, 3)

	// An abrupt transport drop (what a write failure ends in) also releases the slot.
	a6.conn.CloseNow() //nolint:errcheck // dropping the transport on purpose
	e.waitCount(alice, 2)
	a7 := e.open(alice, s2)
	a7.ready(t)
	e.waitCount(alice, 3)

	for _, c := range bobs {
		c.alive(t) // alice's churn never touched bob
	}
}

func TestConnectionCapConcurrentHandshakesNeverExceedLimit(t *testing.T) {
	const limit, attempts = 3, 12
	e := newCapEnv(t, realtime.HubConfig{MaxConnsPerUser: limit})
	alice := createUser(t, e.pool, "alice_cap_conc")
	sess := createSession(t, e.pool, alice)

	// Tickets are issued up front so every goroutine races on the handshake itself.
	tokens := make([]string, attempts)
	for i := range tokens {
		tokens[i] = e.ticket(alice, sess)
	}

	var maxSeen atomic.Int64
	stop := make(chan struct{})
	pollDone := make(chan struct{})
	go func() {
		defer close(pollDone)
		for {
			select {
			case <-stop:
				return
			default:
				if n := int64(e.hub.UserConnectionCount(alice)); n > maxSeen.Load() {
					maxSeen.Store(n)
				}
			}
		}
	}()

	start := make(chan struct{})
	var wg sync.WaitGroup
	var accepted, refused atomic.Int32
	for _, tok := range tokens {
		wg.Add(1)
		go func(tok string) {
			defer wg.Done()
			conn := dialWSWithTicket(t, e.srv, tok)
			frames, errs := startReader(t, conn)
			<-start
			select {
			case f := <-frames:
				if f.Type == "connection.ready" {
					accepted.Add(1)
				}
			case err := <-errs:
				var ce websocket.CloseError
				if errors.As(err, &ce) && ce.Code == realtime.StatusConnectionLimit {
					refused.Add(1)
				}
			case <-time.After(5 * time.Second):
			}
		}(tok)
	}
	close(start)
	wg.Wait()
	close(stop)
	<-pollDone

	if accepted.Load() != limit || refused.Load() != attempts-limit {
		t.Fatalf("accepted=%d refused=%d, want %d and %d", accepted.Load(), refused.Load(), limit, attempts-limit)
	}
	if got := e.hub.UserConnectionCount(alice); got != limit {
		t.Fatalf("final count = %d, want %d", got, limit)
	}
	if maxSeen.Load() > limit {
		t.Fatalf("count reached %d, above the cap of %d", maxSeen.Load(), limit)
	}
}

func TestFailedHandshakesDoNotConsumeCapacity(t *testing.T) {
	var hub *realtime.Hub
	var revokeOnRegister sync.Map // sessionID -> struct{}: revoke it after ticket consumption, before registration
	e := newCapEnv(t, realtime.HubConfig{
		MaxConnsPerUser: 1,
		BeforeRegisterHook: func(_, sessionID string) {
			if _, ok := revokeOnRegister.LoadAndDelete(sessionID); ok && hub != nil {
				hub.CloseSession(sessionID, realtime.StatusSessionEnded, "session ended")
			}
		},
	})
	hub = e.hub
	alice := createUser(t, e.pool, "alice_cap_fail")
	good := createSession(t, e.pool, alice)

	// 1. Bad credentials never reach the hub: garbage, reused, and revoked-session tickets.
	wsURL := "ws" + strings.TrimPrefix(e.srv.URL, "http")
	dialErr := func(ticket string) error {
		ctx, cancel := context.WithTimeout(context.Background(), 3*time.Second)
		defer cancel()
		conn, _, err := websocket.Dial(ctx, wsURL, &websocket.DialOptions{
			Subprotocols: []string{realtime.SubprotocolBase, realtime.TicketSubprotocolPrefix + ticket},
		})
		if err == nil {
			conn.CloseNow() //nolint:errcheck
		}
		return err
	}
	revoked := createSession(t, e.pool, alice)
	revokedTok := e.ticket(alice, revoked)
	if _, err := e.pool.Exec(context.Background(), "UPDATE sessions SET revoked_at = now() WHERE id = $1", revoked); err != nil {
		t.Fatal(err)
	}
	usedTok := e.ticket(alice, good)
	first := dialWSWithTicket(t, e.srv, usedTok) // consumes the ticket and takes the only slot
	fr, _ := startReader(t, first)
	_ = nextFrameOfType(t, fr, "connection.ready", 3*time.Second)
	e.waitCount(alice, 1)
	_ = first.Close(websocket.StatusNormalClosure, "done")
	e.waitCount(alice, 0)
	for i := 0; i < 5; i++ {
		for _, tok := range []string{"not-a-ticket-" + strings.Repeat("x", 40), usedTok, revokedTok} {
			if err := dialErr(tok); err == nil {
				t.Fatal("a bad ticket was accepted")
			}
		}
	}
	e.waitCount(alice, 0)

	// 2. A session revoked between ticket consumption and registration is refused with 4401
	// and, with the cap at 1, still leaves the slot free.
	racy := createSession(t, e.pool, alice)
	revokeOnRegister.Store(racy, struct{}{})
	c := e.open(alice, racy)
	select {
	case err := <-c.errs:
		var ce websocket.CloseError
		if !errors.As(err, &ce) || ce.Code != realtime.StatusSessionEnded {
			t.Fatalf("expected 4401 for the revoked handshake, got %v", err)
		}
	case <-time.After(3 * time.Second):
		t.Fatal("revoked handshake was not closed")
	}
	e.waitCount(alice, 0)

	// 3. The one slot is still available to a valid connection.
	ok := e.open(alice, good)
	ok.ready(t)
	e.waitCount(alice, 1)
	e.open(alice, good).refused(t)
	ok.alive(t)
}

func TestConnectionCapDefaultAppliesWhenUnset(t *testing.T) {
	e := newCapEnv(t, realtime.HubConfig{})
	alice := createUser(t, e.pool, "alice_cap_default")
	sess := createSession(t, e.pool, alice)
	for i := 0; i < 20; i++ {
		e.open(alice, sess).ready(t)
	}
	e.open(alice, sess).refused(t)
	e.waitCount(alice, 20)
}
