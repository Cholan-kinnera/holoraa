package realtime_test

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"log/slog"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/coder/websocket"

	"github.com/Cholan-kinnera/holoraa/backend/internal/logging"
	"github.com/Cholan-kinnera/holoraa/backend/internal/messaging"
	"github.com/Cholan-kinnera/holoraa/backend/internal/realtime"
	"github.com/Cholan-kinnera/holoraa/backend/internal/store/dbstore"
	"github.com/Cholan-kinnera/holoraa/backend/internal/testdb"
)

// P0.3 Slice H: structured realtime events and metrics, against a real database and sockets.

type logSink struct {
	mu sync.Mutex
	b  bytes.Buffer
}

func (l *logSink) Write(p []byte) (int, error) {
	l.mu.Lock()
	defer l.mu.Unlock()
	return l.b.Write(p)
}

func (l *logSink) raw() string {
	l.mu.Lock()
	defer l.mu.Unlock()
	return l.b.String()
}

func (l *logSink) lines() []map[string]any {
	var out []map[string]any
	for _, ln := range strings.Split(strings.TrimSpace(l.raw()), "\n") {
		if ln == "" {
			continue
		}
		m := map[string]any{}
		if json.Unmarshal([]byte(ln), &m) == nil {
			out = append(out, m)
		}
	}
	return out
}

func newSink() (*logSink, *slog.Logger) {
	s := &logSink{}
	return s, logging.New(s, slog.LevelDebug)
}

// find returns the first log line matching event and outcome (and reason when non-empty).
func (l *logSink) find(event, outcome, reason string) map[string]any {
	for _, m := range l.lines() {
		if m["event"] == event && m["outcome"] == outcome && (reason == "" || m["reason"] == reason) {
			return m
		}
	}
	return nil
}

func (l *logSink) waitFor(t *testing.T, event, outcome, reason string) map[string]any {
	t.Helper()
	deadline := time.Now().Add(4 * time.Second)
	for time.Now().Before(deadline) {
		if m := l.find(event, outcome, reason); m != nil {
			return m
		}
		time.Sleep(10 * time.Millisecond)
	}
	t.Fatalf("no %s/%s/%s event logged. Log:\n%s", event, outcome, reason, l.raw())
	return nil
}

func assertNoLeaks(t *testing.T, sink *logSink, secrets ...string) {
	t.Helper()
	raw := sink.raw()
	for _, s := range secrets {
		if s != "" && strings.Contains(raw, s) {
			t.Errorf("log leaks %q:\n%s", s, raw)
		}
	}
}

func TestObservabilityConnectionLifecycleAndCapVisibility(t *testing.T) {
	sink, log := newSink()
	e := newCapEnvWithLog(t, realtime.HubConfig{MaxConnsPerUser: 2}, log)
	user, sess := createUser(t, e.pool, "obs_cap"), ""
	sess = createSession(t, e.pool, user)

	c1 := e.open(user, sess)
	c1.ready(t)
	c2 := e.open(user, sess)
	c2.ready(t)
	c3 := e.open(user, sess)
	c3.refused(t)

	acc := sink.waitFor(t, "ws.connection", "accepted", "")
	if acc["conn_id"] == "" || acc["user_conn_limit"] != float64(2) || acc["user_conns"] == nil || acc["active_connections"] == nil {
		t.Errorf("accepted event lacks bounded fields: %v", acc)
	}
	rej := sink.waitFor(t, "ws.connection", "rejected", "connection_limit")
	if rej["level"] != "WARN" || rej["close_code"] != float64(realtime.StatusConnectionLimit) || rej["user_conn_limit"] != float64(2) || rej["conn_id"] == "" {
		t.Errorf("cap rejection event wrong: %v", rej)
	}

	// A normal client close is logged with its code, a category, and a duration.
	if err := c1.conn.Close(websocket.StatusNormalClosure, ""); err != nil && !errors.Is(err, context.Canceled) {
		t.Logf("client close: %v", err)
	}
	cl := sink.waitFor(t, "ws.connection", "closed", "normal")
	if cl["close_code"] != float64(1000) || cl["duration_ms"] == nil || cl["conn_id"] == "" {
		t.Errorf("closed event wrong: %v", cl)
	}

	// An abrupt drop is categorised as dropped.
	_ = c2.conn.CloseNow()
	if d := sink.waitFor(t, "ws.connection", "closed", "dropped"); d["close_code"] != float64(-1) {
		t.Errorf("dropped event wrong: %v", d)
	}

	snap := e.hub.Observer().Snapshot()
	if snap["events_total{event=ws.connection,outcome=accepted}"] != 2 ||
		snap["events_total{event=ws.connection,outcome=rejected,reason=connection_limit}"] != 1 ||
		snap["ws_connection_count"] != 2 {
		t.Errorf("metrics wrong: %v", snap)
	}
	// No identifier of a person or session ever appears in connection events.
	assertNoLeaks(t, sink, user, sess)
}

func TestObservabilitySessionTerminationVisibility(t *testing.T) {
	sink, log := newSink()
	e := newCapEnvWithLog(t, realtime.HubConfig{}, log)
	user := createUser(t, e.pool, "obs_term")
	s1, s2 := createSession(t, e.pool, user), createSession(t, e.pool, user)
	c1, c2 := e.open(user, s1), e.open(user, s1)
	c1.ready(t)
	c2.ready(t)
	other := e.open(user, s2)
	other.ready(t)

	e.hub.CloseSession(s1, realtime.StatusSessionEnded, "session ended")

	term := sink.waitFor(t, "session.terminate", "closed", "session_ended")
	if term["connections_closed"] != float64(2) || term["close_code"] != float64(realtime.StatusSessionEnded) {
		t.Errorf("termination event wrong: %v", term)
	}
	cl := sink.waitFor(t, "ws.connection", "closed", "session_ended")
	if cl["close_code"] != float64(realtime.StatusSessionEnded) {
		t.Errorf("close event wrong: %v", cl)
	}
	other.alive(t) // the sibling session is untouched
	if got := e.hub.Observer().Snapshot()["events_total{event=session.terminate,outcome=closed,reason=session_ended}"]; got != 1 {
		t.Errorf("termination counter = %d", got)
	}
	assertNoLeaks(t, sink, user, s1, s2)
}

func TestObservabilityRevokedHandshakeIsVisibleAndFreesNoSlot(t *testing.T) {
	sink, log := newSink()
	e := newCapEnvWithLog(t, realtime.HubConfig{MaxConnsPerUser: 1}, log)
	user := createUser(t, e.pool, "obs_rev")
	s1 := createSession(t, e.pool, user)
	e.hub.CloseSession(s1, realtime.StatusSessionEnded, "session ended") // tombstone before any connect
	tok := e.ticket(user, s1)
	conn := dialWSWithTicket(t, e.srv, tok)
	_, errs := startReader(t, conn)
	select {
	case <-errs:
	case <-time.After(3 * time.Second):
		t.Fatal("revoked session was not closed")
	}
	rej := sink.waitFor(t, "ws.connection", "rejected", "session_revoked")
	if rej["close_code"] != float64(realtime.StatusSessionEnded) {
		t.Errorf("rejection wrong: %v", rej)
	}
	assertNoLeaks(t, sink, tok, s1, user)
}

func TestObservabilityDeliveryReadAcksAndContentRedaction(t *testing.T) {
	sink, log := newSink()
	pool := testdb.Pool(t)
	msgSvc := messaging.NewService(pool)
	tickets := realtime.NewTicketService(pool)
	hub := realtime.NewHub(pool, msgSvc, log, realtime.HubConfig{})
	defer hub.Close()
	relay := realtime.NewOutboxRelay(pool, hub, tickets, log, realtime.RelayConfig{PollInterval: 30 * time.Millisecond})
	hub.SetRelayNotifier(relay)
	msgSvc.SetRealtimeHooks(relay, hub)
	rctx, cancel := context.WithCancel(context.Background())
	defer cancel()
	go relay.Run(rctx)
	srv := startTestWSServer(t, pool, hub, tickets)
	ctx := context.Background()

	alice, bob := createUser(t, pool, "obs_alice"), createUser(t, pool, "obs_bob")
	makeMutual(t, pool, alice, bob)
	conv, _, err := msgSvc.GetOrCreateDirectConversation(ctx, alice, "obs_bob")
	if err != nil {
		t.Fatal(err)
	}
	aSess, bSess := createSession(t, pool, alice), createSession(t, pool, bob)
	aTok, _, _ := tickets.Issue(ctx, alice, aSess)
	bTok, _, _ := tickets.Issue(ctx, bob, bSess)
	aConn := dialWSWithTicket(t, srv, aTok)
	aCh, _ := startReader(t, aConn)
	_ = nextFrameOfType(t, aCh, "connection.ready", 2*time.Second)
	bConn := dialWSWithTicket(t, srv, bTok)
	bCh, _ := startReader(t, bConn)
	_ = nextFrameOfType(t, bCh, "connection.ready", 2*time.Second)

	const body = "e2e1.TOP-SECRET-BODY-9f3c"
	writeFrame(t, aConn, "message.send", map[string]string{"conversationId": conv.ID, "clientMessageId": messaging.NewUUID(), "content": body})
	ack := nextFrameOfType(t, aCh, "message.ack", 2*time.Second)
	created := nextFrameOfType(t, bCh, "message.created", 2*time.Second)
	_ = created
	msgID := ack.Payload["messageId"].(string)
	seq := ack.Payload["sequenceNum"]

	writeFrame(t, bConn, "message.delivered", map[string]interface{}{"conversationId": conv.ID, "sequenceNum": seq})
	writeFrame(t, bConn, "message.read", map[string]string{"conversationId": conv.ID, "messageId": msgID})
	// A malformed acknowledgement is classified as a rejection, not an acceptance.
	writeFrame(t, bConn, "message.delivered", map[string]string{"conversationId": "not-a-uuid", "messageId": msgID})

	sink.waitFor(t, "message.send", "accepted", "")
	if d := sink.waitFor(t, "message.delivered", "accepted", ""); d["mode"] != "watermark" {
		t.Errorf("delivered event wrong: %v", d)
	}
	sink.waitFor(t, "message.read", "accepted", "")
	bad := sink.waitFor(t, "message.delivered", "rejected", "bad_request")
	if bad["level"] != "WARN" {
		t.Errorf("rejection level: %v", bad)
	}
	// Outbox publication success is visible and counted by event type.
	pub := sink.waitFor(t, "outbox.publish", "published", "")
	if pub["event_type"] == nil || pub["event_id"] == nil {
		t.Errorf("publish event lacks correlation fields: %v", pub)
	}
	if hub.Observer().Snapshot()["events_total{event=outbox.publish,outcome=published}"] < 1 {
		t.Error("outbox publish counter missing")
	}

	// Privacy: no message content, ticket, session or user identifier is ever logged.
	assertNoLeaks(t, sink, body, aTok, bTok, aSess, bSess, alice, bob)
}

func TestObservabilityOutboxRetryAndPoisonVisibility(t *testing.T) {
	sink, log := newSink()
	pool := testdb.Pool(t)
	msgSvc := messaging.NewService(pool)
	tickets := realtime.NewTicketService(pool)
	hub := realtime.NewHub(pool, msgSvc, log, realtime.HubConfig{})
	defer hub.Close()
	ctx := context.Background()

	alice, bob := createUser(t, pool, "obs_o_alice"), createUser(t, pool, "obs_o_bob")
	makeMutual(t, pool, alice, bob)
	conv, _, err := msgSvc.GetOrCreateDirectConversation(ctx, alice, "obs_o_bob")
	if err != nil {
		t.Fatal(err)
	}
	bTok, _, _ := tickets.Issue(ctx, bob, createSession(t, pool, bob))
	srv := startTestWSServer(t, pool, hub, tickets)
	bConn := dialWSWithTicket(t, srv, bTok)
	bCh, _ := startReader(t, bConn)
	_ = nextFrameOfType(t, bCh, "connection.ready", 2*time.Second)
	if _, err := msgSvc.SendMessage(ctx, alice, conv.ID, messaging.NewUUID(), "obs outbox body"); err != nil {
		t.Fatal(err)
	}

	// Attempt 1 fails before commit: a retry is scheduled and visible.
	failing := true
	relay := realtime.NewOutboxRelay(pool, hub, tickets, log, realtime.RelayConfig{
		WorkerID: "obs-worker",
		BeforeCommitHook: func(_ context.Context, _ dbstore.ClaimOutboxBatchWithLeaseRow) error {
			if failing {
				return errors.New("simulated failure")
			}
			return nil
		},
	})
	if _, err := relay.ProcessOnce(ctx); err != nil {
		t.Fatal(err)
	}
	retry := sink.waitFor(t, "outbox.publish", "retry", "processing_failed")
	if retry["level"] != "WARN" || retry["attempts"] != float64(1) || retry["retry_in_ms"] == nil || retry["event_type"] == nil {
		t.Errorf("retry event wrong: %v", retry)
	}

	// Next attempt succeeds: success is recorded and the retry counter stays at one.
	failing = false
	if _, err := pool.Exec(ctx, "UPDATE outbox_events SET lease_expires_at = now() - interval '1 second' WHERE conversation_id = $1", conv.ID); err != nil {
		t.Fatal(err)
	}
	if n, err := relay.ProcessOnce(ctx); err != nil || n != 1 {
		t.Fatalf("retry run: n=%d err=%v", n, err)
	}
	sink.waitFor(t, "outbox.publish", "published", "")
	snap := hub.Observer().Snapshot()
	if snap["events_total{event=outbox.publish,outcome=retry,reason=processing_failed}"] != 1 ||
		snap["events_total{event=outbox.publish,outcome=published}"] != 1 ||
		snap["outbox_process_count"] != 1 {
		t.Errorf("outbox metrics wrong: %v", snap)
	}

	// Exhausted attempts are quarantined and reported as poison with the reason category.
	if _, err := msgSvc.SendMessage(ctx, alice, conv.ID, messaging.NewUUID(), "second"); err != nil {
		t.Fatal(err)
	}
	failing = true
	poisonRelay := realtime.NewOutboxRelay(pool, hub, tickets, log, realtime.RelayConfig{
		WorkerID: "obs-poison", MaxAttempts: 1,
		BeforeCommitHook: func(context.Context, dbstore.ClaimOutboxBatchWithLeaseRow) error { return errors.New("always fails") },
	})
	if _, err := poisonRelay.ProcessOnce(ctx); err != nil {
		t.Fatal(err)
	}
	p := sink.waitFor(t, "outbox.publish", "poison", "max_attempts")
	if p["level"] != "ERROR" {
		t.Errorf("poison level: %v", p)
	}
	assertNoLeaks(t, sink, "obs outbox body", "second", bTok)
}

func TestObservabilityPanickingLoggerNeverBreaksRealtime(t *testing.T) {
	e := newCapEnvWithLog(t, realtime.HubConfig{MaxConnsPerUser: 1}, slog.New(panicLogHandler{}))
	user := createUser(t, e.pool, "obs_panic")
	sess := createSession(t, e.pool, user)

	c1 := e.open(user, sess)
	c1.ready(t) // accepted event logs through the failing logger
	c1.alive(t)
	e.open(user, sess).refused(t) // the rejection event also goes through it
	c1.alive(t)
	e.hub.CloseSession(sess, realtime.StatusSessionEnded, "session ended")
	e.waitCount(user, 0)
	if got := e.hub.Observer().Snapshot()["events_total{event=ws.connection,outcome=rejected,reason=connection_limit}"]; got != 1 {
		t.Errorf("counting must survive a failing logger, got %d", got)
	}
}

type panicLogHandler struct{}

func (panicLogHandler) Enabled(context.Context, slog.Level) bool  { return true }
func (panicLogHandler) Handle(context.Context, slog.Record) error { panic("logger exploded") }
func (h panicLogHandler) WithAttrs([]slog.Attr) slog.Handler      { return h }
func (h panicLogHandler) WithGroup(string) slog.Handler           { return h }

func TestObservabilityMetricsSnapshotIsEmittedWithGauges(t *testing.T) {
	sink, log := newSink()
	e := newCapEnvWithLog(t, realtime.HubConfig{SessionCheckInterval: 20 * time.Millisecond}, log)
	user := createUser(t, e.pool, "obs_gauge")
	c := e.open(user, createSession(t, e.pool, user))
	c.ready(t)

	deadline := time.Now().Add(4 * time.Second)
	for time.Now().Before(deadline) {
		for _, m := range sink.lines() {
			if m["event"] != "realtime.metrics" {
				continue
			}
			mm, _ := m["metrics"].(map[string]any)
			if mm["ws_active_connections"] == float64(1) && mm["ws_active_users"] == float64(1) &&
				mm["events_total{event=ws.connection,outcome=accepted}"] == float64(1) {
				return
			}
		}
		time.Sleep(20 * time.Millisecond)
	}
	t.Fatalf("no metrics snapshot with gauges. Log:\n%s", sink.raw())
}
