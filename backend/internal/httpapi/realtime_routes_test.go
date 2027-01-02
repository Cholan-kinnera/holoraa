package httpapi

import (
	"bytes"
	"context"
	"crypto/rand"
	"encoding/json"
	"fmt"
	"log/slog"
	"net/http"
	"net/http/httptest"
	"slices"
	"strconv"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/coder/websocket"

	"github.com/Cholan-kinnera/holoraa/backend/internal/auth"
	"github.com/Cholan-kinnera/holoraa/backend/internal/health"
	"github.com/Cholan-kinnera/holoraa/backend/internal/messaging"
	"github.com/Cholan-kinnera/holoraa/backend/internal/profile"
	"github.com/Cholan-kinnera/holoraa/backend/internal/push"
	"github.com/Cholan-kinnera/holoraa/backend/internal/realtime"
	"github.com/Cholan-kinnera/holoraa/backend/internal/testdb"
)

type syncBuffer struct {
	mu  sync.Mutex
	buf bytes.Buffer
}

func (b *syncBuffer) Write(p []byte) (int, error) {
	b.mu.Lock()
	defer b.mu.Unlock()
	return b.buf.Write(p)
}

func (b *syncBuffer) String() string {
	b.mu.Lock()
	defer b.mu.Unlock()
	return b.buf.String()
}

type realtimeFixture struct {
	authFixture
	srv      *httptest.Server
	hub      *realtime.Hub
	tickets  *realtime.TicketService
	relay    *realtime.OutboxRelay
	safeLogs *syncBuffer
	push     *push.Service
	pushed   *fakePush
}

// fakePush stands in for the push services, so tests never use the network.
type fakePush struct {
	mu     sync.Mutex
	status int
	got    []*http.Request
}

func (p *fakePush) RoundTrip(r *http.Request) (*http.Response, error) {
	p.mu.Lock()
	defer p.mu.Unlock()
	p.got = append(p.got, r)
	return &http.Response{StatusCode: p.status, Body: http.NoBody, Request: r}, nil
}

func (p *fakePush) requests() []*http.Request {
	p.mu.Lock()
	defer p.mu.Unlock()
	return slices.Clone(p.got)
}

func (p *fakePush) setStatus(status int) {
	p.mu.Lock()
	defer p.mu.Unlock()
	p.status = status
}

func newRealtimeFixture(t *testing.T) realtimeFixture {
	return newRealtimeFixtureWithHubConfig(t, realtime.HubConfig{})
}

func newRealtimeFixtureWithHubConfig(t *testing.T, hubCfg realtime.HubConfig) realtimeFixture {
	t.Helper()
	pool := testdb.Pool(t)
	safeLogs := &syncBuffer{}
	log := slog.New(slog.NewJSONHandler(safeLogs, nil))
	sender := &memSender{}
	authSvc := auth.New(pool, []byte(testSecret), sender, rand.Reader)
	msgSvc := messaging.NewService(pool)
	tickets := realtime.NewTicketService(pool)
	hub := realtime.NewHub(pool, msgSvc, log, hubCfg)
	relay := realtime.NewOutboxRelay(pool, hub, tickets, log, realtime.RelayConfig{PollInterval: 25 * time.Millisecond})
	hub.SetRelayNotifier(relay)
	msgSvc.SetRealtimeHooks(relay, hub)
	pushed := &fakePush{status: http.StatusCreated}
	pushSvc, err := push.New(pool, []byte(testSecret), testOrigin, log, pushed)
	if err != nil {
		t.Fatal(err)
	}
	hub.SetOnAway(pushSvc.Notify)
	t.Cleanup(pushSvc.Close)

	relayCtx, relayCancel := context.WithCancel(context.Background())
	relayDone := make(chan struct{})
	go func() {
		defer close(relayDone)
		relay.Run(relayCtx)
	}()

	router := NewRouter(Deps{
		Log:       log,
		Health:    health.New(pool, time.Second, log),
		Auth:      authSvc,
		Profiles:  profile.NewRepo(pool),
		Messaging: msgSvc,
		Tickets:   tickets,
		Hub:       hub,
		Push:      pushSvc,
		Security:  Security{CookieName: testCookieName, CookieSecure: true, AllowedOrigins: []string{testOrigin}},
	})
	srv := httptest.NewServer(router)
	t.Cleanup(func() {
		relayCancel()
		hub.Close()
		<-relayDone
		srv.Close()
	})

	return realtimeFixture{
		authFixture: authFixture{pool: pool, h: router, mail: sender, auth: authSvc, msg: msgSvc},
		srv:         srv,
		hub:         hub,
		tickets:     tickets,
		relay:       relay,
		safeLogs:    safeLogs,
		push:        pushSvc,
		pushed:      pushed,
	}
}

func (f realtimeFixture) issueTicket(t *testing.T, cookie *http.Cookie, csrf string) string {
	t.Helper()
	headers := map[string]string{"Origin": testOrigin, "X-CSRF-Token": csrf}
	rec := f.do(http.MethodPost, "/v1/realtime/ticket", "", headers, cookie)
	if rec.Code != http.StatusCreated {
		t.Fatalf("POST /v1/realtime/ticket: %d %s", rec.Code, rec.Body.String())
	}
	var resp struct {
		Ticket    string `json:"ticket"`
		ExpiresIn int    `json:"expiresIn"`
	}
	if err := json.Unmarshal(rec.Body.Bytes(), &resp); err != nil {
		t.Fatal(err)
	}
	if resp.ExpiresIn != 60 || len(resp.Ticket) < 32 {
		t.Fatalf("unexpected ticket response: %+v", resp)
	}
	return resp.Ticket
}

func TestRealtimeRoutesAuthOriginAndRedaction(t *testing.T) {
	f := newRealtimeFixture(t)

	// 1. Unauthenticated ticket issuance fails closed.
	rec := f.do(http.MethodPost, "/v1/realtime/ticket", "", map[string]string{"Origin": testOrigin}, nil)
	if rec.Code != http.StatusUnauthorized {
		t.Fatalf("POST /v1/realtime/ticket unauthenticated: %d, want 401", rec.Code)
	}

	aliceCookie := f.signIn(t, "alice-rt-sec@example.test")
	aliceCSRF := f.csrf(t, aliceCookie)

	// Missing CSRF on /v1/realtime/ticket fails 403.
	rec = f.do(http.MethodPost, "/v1/realtime/ticket", "", map[string]string{"Origin": testOrigin}, aliceCookie)
	if rec.Code != http.StatusForbidden {
		t.Fatalf("POST /v1/realtime/ticket without CSRF: %d, want 403", rec.Code)
	}

	ticket := f.issueTicket(t, aliceCookie, aliceCSRF)

	wsURL := "ws" + strings.TrimPrefix(f.srv.URL, "http") + "/v1/realtime/ws"
	ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
	defer cancel()

	// 2. Disallowed Origin rejected with 403 BEFORE ticket consumption!
	_, respEvil, err := websocket.Dial(ctx, wsURL, &websocket.DialOptions{
		HTTPHeader:   http.Header{"Origin": []string{"https://evil.example.com"}},
		Subprotocols: []string{realtime.SubprotocolBase, realtime.TicketSubprotocolPrefix + ticket},
	})
	if err == nil || respEvil == nil || respEvil.StatusCode != http.StatusForbidden {
		t.Fatalf("evil origin expected 403, got resp=%v err=%v", respEvil, err)
	}

	// 3. Session cookie or ?session= without valid ticket MUST be rejected with 401 (never accepted as WS auth).
	_, respCookieOnly, err := websocket.Dial(ctx, wsURL, &websocket.DialOptions{
		HTTPHeader: http.Header{
			"Origin": []string{testOrigin},
			"Cookie": []string{aliceCookie.Name + "=" + aliceCookie.Value},
		},
	})
	if err == nil || respCookieOnly == nil || respCookieOnly.StatusCode != http.StatusUnauthorized {
		t.Fatalf("cookie-only WS upgrade expected 401, got resp=%v err=%v", respCookieOnly, err)
	}

	_, respSessQuery, err := websocket.Dial(ctx, wsURL+"?session="+aliceCookie.Value, &websocket.DialOptions{
		HTTPHeader: http.Header{"Origin": []string{testOrigin}},
	})
	if err == nil || respSessQuery == nil || respSessQuery.StatusCode != http.StatusUnauthorized {
		t.Fatalf("session query WS upgrade expected 401, got resp=%v err=%v", respSessQuery, err)
	}

	// 4. Same ticket STILL works with valid Origin (proving step 2 did not burn it!).
	conn, respOK, err := websocket.Dial(ctx, wsURL, &websocket.DialOptions{
		HTTPHeader:   http.Header{"Origin": []string{testOrigin}},
		Subprotocols: []string{realtime.SubprotocolBase, realtime.TicketSubprotocolPrefix + ticket},
	})
	if err != nil {
		t.Fatalf("valid WS dial failed: %v", err)
	}
	defer conn.Close(websocket.StatusNormalClosure, "")
	if respOK.Header.Get("Sec-WebSocket-Protocol") != realtime.SubprotocolBase {
		t.Fatalf("unexpected subprotocol echo: %q", respOK.Header.Get("Sec-WebSocket-Protocol"))
	}

	// 5. Replaying same ticket fails with 401.
	_, respReplay, err := websocket.Dial(ctx, wsURL, &websocket.DialOptions{
		HTTPHeader:   http.Header{"Origin": []string{testOrigin}},
		Subprotocols: []string{realtime.SubprotocolBase, realtime.TicketSubprotocolPrefix + ticket},
	})
	if err == nil || respReplay == nil || respReplay.StatusCode != http.StatusUnauthorized {
		t.Fatalf("ticket replay expected 401, got resp=%v err=%v", respReplay, err)
	}

	// 6. Query-string ticket (?ticket=...) MUST be strictly rejected with 401 (never accepted as fallback),
	// leave the ticket unconsumed, and never leak any ticket into logs.
	ticketStrict := f.issueTicket(t, aliceCookie, aliceCSRF)
	_, respQueryRejected, err := websocket.Dial(ctx, wsURL+"?ticket="+ticketStrict, &websocket.DialOptions{
		HTTPHeader: http.Header{"Origin": []string{testOrigin}},
	})
	if err == nil || respQueryRejected == nil || respQueryRejected.StatusCode != http.StatusUnauthorized {
		t.Fatalf("query-string ?ticket= expected 401, got resp=%v err=%v", respQueryRejected, err)
	}
	// Even with Sec-WebSocket-Protocol present, passing ?ticket= query param is rejected.
	_, respQueryMixed, err := websocket.Dial(ctx, wsURL+"?ticket="+ticketStrict, &websocket.DialOptions{
		HTTPHeader:   http.Header{"Origin": []string{testOrigin}},
		Subprotocols: []string{realtime.SubprotocolBase, realtime.TicketSubprotocolPrefix + ticketStrict},
	})
	if err == nil || respQueryMixed == nil || respQueryMixed.StatusCode != http.StatusUnauthorized {
		t.Fatalf("mixed query-string ?ticket= expected 401, got resp=%v err=%v", respQueryMixed, err)
	}

	// Clean Sec-WebSocket-Protocol dial with ticketStrict still succeeds and never echoes ticket.
	conn2, resp2, err := websocket.Dial(ctx, wsURL, &websocket.DialOptions{
		HTTPHeader:   http.Header{"Origin": []string{testOrigin}},
		Subprotocols: []string{realtime.SubprotocolBase, realtime.TicketSubprotocolPrefix + ticketStrict},
	})
	if err != nil {
		t.Fatalf("subprotocol ticket dial failed: %v", err)
	}
	if resp2.Header.Get("Sec-WebSocket-Protocol") != realtime.SubprotocolBase {
		t.Fatalf("unexpected subprotocol echo: %q", resp2.Header.Get("Sec-WebSocket-Protocol"))
	}
	_ = conn2.Close(websocket.StatusNormalClosure, "")

	logDump := f.safeLogs.String()
	if strings.Contains(logDump, ticket) || strings.Contains(logDump, ticketStrict) {
		t.Fatalf("secret ticket leaked into server logs!")
	}
}

func TestRealtimeRoutesDisconnectReconnectCatchup(t *testing.T) {
	f := newRealtimeFixture(t)

	aliceCookie := f.signIn(t, "alice-rec@example.test")
	aliceCSRF := f.csrf(t, aliceCookie)
	aliceHeaders := map[string]string{"Origin": testOrigin, "Content-Type": jsonCT, "X-CSRF-Token": aliceCSRF}

	bobCookie := f.signIn(t, "bob-rec@example.test")
	bobCSRF := f.csrf(t, bobCookie)
	bobHeaders := map[string]string{"Origin": testOrigin, "Content-Type": jsonCT, "X-CSRF-Token": bobCSRF}

	f.do(http.MethodPatch, "/v1/me", `{"username":"alice_ws_rec"}`, aliceHeaders, aliceCookie)
	f.do(http.MethodPatch, "/v1/me", `{"username":"bob_ws_rec"}`, bobHeaders, bobCookie)
	f.do(http.MethodPost, "/v1/users/bob_ws_rec/follow", "", aliceHeaders, aliceCookie)
	f.do(http.MethodPost, "/v1/users/alice_ws_rec/follow", "", bobHeaders, bobCookie)

	rec := f.do(http.MethodPost, "/v1/conversations/direct", `{"targetUsername":"bob_ws_rec"}`, aliceHeaders, aliceCookie)
	if rec.Code != http.StatusCreated {
		t.Fatalf("create conv: %d %s", rec.Code, rec.Body.String())
	}
	var conv messaging.Conversation
	_ = json.Unmarshal(rec.Body.Bytes(), &conv)

	wsURL := "ws" + strings.TrimPrefix(f.srv.URL, "http") + "/v1/realtime/ws"
	ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
	defer cancel()

	// Bob connects, receives message 1 over WS, then disconnects.
	bTicket1 := f.issueTicket(t, bobCookie, bobCSRF)
	bConn1, _, err := websocket.Dial(ctx, wsURL, &websocket.DialOptions{
		HTTPHeader:   http.Header{"Origin": []string{testOrigin}},
		Subprotocols: []string{realtime.SubprotocolBase, realtime.TicketSubprotocolPrefix + bTicket1},
	})
	if err != nil {
		t.Fatalf("bob ws dial 1: %v", err)
	}
	_, _, _ = bConn1.Read(ctx) // connection.ready

	rec = f.do(http.MethodPost, "/v1/conversations/"+conv.ID+"/messages",
		fmt.Sprintf(`{"clientMessageId":"%s","content":"e2e1.Msg-1-online"}`, messaging.NewUUID()), aliceHeaders, aliceCookie)
	if rec.Code != http.StatusCreated {
		t.Fatalf("send msg 1: %d", rec.Code)
	}
	var m1 messaging.Message
	_ = json.Unmarshal(rec.Body.Bytes(), &m1)

	_, rawM1, err := bConn1.Read(ctx)
	if err != nil {
		t.Fatalf("bob read m1 over ws: %v", err)
	}
	if !strings.Contains(string(rawM1), m1.ID) {
		t.Fatalf("expected msg1 ID over WS, got %s", string(rawM1))
	}

	// Bob goes offline.
	_ = bConn1.Close(websocket.StatusNormalClosure, "offline")

	// Alice sends msg 2 & msg 3 while Bob is disconnected.
	rec = f.do(http.MethodPost, "/v1/conversations/"+conv.ID+"/messages",
		fmt.Sprintf(`{"clientMessageId":"%s","content":"e2e1.Msg-2-offline"}`, messaging.NewUUID()), aliceHeaders, aliceCookie)
	if rec.Code != http.StatusCreated {
		t.Fatalf("send msg 2: %d", rec.Code)
	}
	rec = f.do(http.MethodPost, "/v1/conversations/"+conv.ID+"/messages",
		fmt.Sprintf(`{"clientMessageId":"%s","content":"e2e1.Msg-3-offline"}`, messaging.NewUUID()), aliceHeaders, aliceCookie)
	if rec.Code != http.StatusCreated {
		t.Fatalf("send msg 3: %d", rec.Code)
	}

	// Bob reconnects with a fresh ticket and catches up missed messages via REST keyset ?after=m1.ID.
	bTicket2 := f.issueTicket(t, bobCookie, bobCSRF)
	bConn2, _, err := websocket.Dial(ctx, wsURL, &websocket.DialOptions{
		HTTPHeader:   http.Header{"Origin": []string{testOrigin}},
		Subprotocols: []string{realtime.SubprotocolBase, realtime.TicketSubprotocolPrefix + bTicket2},
	})
	if err != nil {
		t.Fatalf("bob ws dial 2: %v", err)
	}
	defer bConn2.Close(websocket.StatusNormalClosure, "")
	_, readyRaw, err := bConn2.Read(ctx)
	if err != nil || !strings.Contains(string(readyRaw), "connection.ready") {
		t.Fatalf("expected connection.ready on reconnect, got %q err=%v", string(readyRaw), err)
	}

	rec = f.do(http.MethodGet, fmt.Sprintf("/v1/conversations/%s/messages?after=%s&limit=50", conv.ID, m1.ID), "", nil, bobCookie)
	if rec.Code != http.StatusOK {
		t.Fatalf("GET catchup messages: %d %s", rec.Code, rec.Body.String())
	}
	var page messaging.MessagesPage
	_ = json.Unmarshal(rec.Body.Bytes(), &page)
	if len(page.Messages) != 2 || page.Messages[0].SequenceNum != 2 || page.Messages[1].SequenceNum != 3 {
		t.Fatalf("unexpected catchup page: %+v", page)
	}
}

func TestTicketIssuanceRateLimiting(t *testing.T) {
	f := newRealtimeFixture(t)
	cookie := f.signIn(t, "ticket-limit@example.test")
	csrf := f.csrf(t, cookie)
	headers := map[string]string{
		"Origin":       testOrigin,
		"Content-Type": jsonCT,
		"X-CSRF-Token": csrf,
	}

	// First 10 ticket requests succeed (TicketLimiter defaults to 10/min)
	for i := 0; i < 10; i++ {
		rec := f.do(http.MethodPost, "/v1/realtime/ticket", "{}", headers, cookie)
		if rec.Code != http.StatusCreated {
			t.Fatalf("ticket %d: expected 201 Created, got %d %s", i+1, rec.Code, rec.Body.String())
		}
	}

	// 11th ticket request hits rate limit
	rec := f.do(http.MethodPost, "/v1/realtime/ticket", "{}", headers, cookie)
	if rec.Code != http.StatusTooManyRequests {
		t.Fatalf("11th ticket request: expected 429 Too Many Requests, got %d %s", rec.Code, rec.Body.String())
	}
	// Retry-After is whole delta-seconds, at least 1 and never more than the 1 minute window.
	ra := rec.Header().Get("Retry-After")
	secs, convErr := strconv.Atoi(ra)
	if convErr != nil || strconv.Itoa(secs) != ra || secs < 1 || secs > 60 {
		t.Fatalf("Retry-After = %q, want whole seconds from 1 to 60", ra)
	}
	if got := rec.Header().Get("Content-Type"); got != "application/problem+json" {
		t.Fatalf("expected problem+json, got %q", got)
	}
}

// P0.3 Slice H: ticket issuance, rate limiting and rejection are visible as structured events,
// correlated by request ID, without ever logging the ticket, cookie or CSRF token.
func TestTicketObservabilityRateLimitAndRedaction(t *testing.T) {
	f := newRealtimeFixture(t)
	cookie := f.signIn(t, "ticket-obs@example.test")
	csrf := f.csrf(t, cookie)
	headers := map[string]string{"Origin": testOrigin, "Content-Type": jsonCT, "X-CSRF-Token": csrf, "X-Request-Id": "obs-req-1"}

	var tickets []string
	for i := 0; i < 10; i++ {
		rec := f.do(http.MethodPost, "/v1/realtime/ticket", "{}", headers, cookie)
		if rec.Code != http.StatusCreated {
			t.Fatalf("ticket %d: %d", i+1, rec.Code)
		}
		var body realtimeTicketResponse
		if err := json.Unmarshal(rec.Body.Bytes(), &body); err != nil {
			t.Fatal(err)
		}
		tickets = append(tickets, body.Ticket)
	}
	limited := f.do(http.MethodPost, "/v1/realtime/ticket", "{}", headers, cookie)
	if limited.Code != http.StatusTooManyRequests {
		t.Fatalf("expected 429, got %d", limited.Code)
	}

	// A WebSocket upgrade without a ticket, and with an unknown ticket, are both visible rejections.
	const bogus = "BOGUSTICKETVALUE0123456789"
	f.do(http.MethodGet, "/v1/realtime/ws", "", map[string]string{"Origin": testOrigin}, nil)
	f.do(http.MethodGet, "/v1/realtime/ws", "", map[string]string{"Origin": testOrigin, "Sec-WebSocket-Protocol": realtime.TicketSubprotocolPrefix + bogus}, nil)

	events := map[string][]map[string]any{}
	for _, ln := range strings.Split(strings.TrimSpace(f.safeLogs.String()), "\n") {
		var m map[string]any
		if json.Unmarshal([]byte(ln), &m) != nil || m["event"] == nil {
			continue
		}
		key := fmt.Sprintf("%v/%v/%v", m["event"], m["outcome"], m["reason"])
		events[key] = append(events[key], m)
	}

	if n := len(events["ticket.issue/issued/<nil>"]); n != 10 {
		t.Errorf("issued events = %d, want 10", n)
	}
	rl := events["ticket.issue/rate_limited/<nil>"]
	if len(rl) != 1 {
		t.Fatalf("rate_limited events = %d, want 1 (%v)", len(rl), events)
	}
	ra, _ := strconv.Atoi(limited.Header().Get("Retry-After"))
	if rl[0]["level"] != "WARN" || rl[0]["status"] != float64(429) || rl[0]["retry_after_seconds"] != float64(ra) || rl[0]["request_id"] != "obs-req-1" {
		t.Errorf("rate limit event wrong: %v (Retry-After %d)", rl[0], ra)
	}
	if len(events["ws.upgrade/rejected/ticket_missing"]) != 1 || len(events["ticket.consume/rejected/invalid_expired_or_used"]) != 1 {
		t.Errorf("upgrade rejections not visible: %v", events)
	}
	if got := f.hub.Observer().Snapshot()["events_total{event=ticket.issue,outcome=rate_limited}"]; got != 1 {
		t.Errorf("rate limit counter = %d", got)
	}

	raw := f.safeLogs.String()
	secrets := append([]string{bogus, cookie.Value, csrf}, tickets...)
	for _, secret := range secrets {
		if secret != "" && strings.Contains(raw, secret) {
			t.Errorf("log leaks %q", secret)
		}
	}
}

func TestRealtimeLogoutClosesOnlyLoggedOutSessionWith4401(t *testing.T) {
	f := newRealtimeFixture(t)
	ctx := context.Background()

	aliceCookie1 := f.signIn(t, "alice-logout-ws@example.test")
	aliceCSRF1 := f.csrf(t, aliceCookie1)
	if _, err := f.pool.Exec(ctx, "UPDATE auth_events SET created_at = now() - interval '2 minutes' WHERE kind = 'otp_sent'"); err != nil {
		t.Fatal(err)
	}
	aliceCookie2 := f.signIn(t, "alice-logout-ws@example.test")
	aliceCSRF2 := f.csrf(t, aliceCookie2)

	bobCookie := f.signIn(t, "bob-logout-ws@example.test")
	bobCSRF := f.csrf(t, bobCookie)

	hAlice1 := map[string]string{"Origin": testOrigin, "Content-Type": jsonCT, "X-CSRF-Token": aliceCSRF1}
	hBob := map[string]string{"Origin": testOrigin, "Content-Type": jsonCT, "X-CSRF-Token": bobCSRF}
	f.do(http.MethodPatch, "/v1/me", `{"username":"alice_logout_ws"}`, hAlice1, aliceCookie1)
	f.do(http.MethodPatch, "/v1/me", `{"username":"bob_logout_ws"}`, hBob, bobCookie)
	f.do(http.MethodPost, "/v1/users/bob_logout_ws/follow", "", hAlice1, aliceCookie1)
	f.do(http.MethodPost, "/v1/users/alice_logout_ws/follow", "", hBob, bobCookie)

	rec := f.do(http.MethodPost, "/v1/conversations/direct", `{"targetUsername":"bob_logout_ws"}`, hAlice1, aliceCookie1)
	if rec.Code != http.StatusCreated {
		t.Fatalf("create conv: %d %s", rec.Code, rec.Body.String())
	}
	var conv messaging.Conversation
	_ = json.Unmarshal(rec.Body.Bytes(), &conv)

	wsURL := "ws" + strings.TrimPrefix(f.srv.URL, "http") + "/v1/realtime/ws"
	cancelCtx, cancel := context.WithTimeout(ctx, 5*time.Second)
	defer cancel()

	t1 := f.issueTicket(t, aliceCookie1, aliceCSRF1)
	staleT1 := f.issueTicket(t, aliceCookie1, aliceCSRF1)
	t2 := f.issueTicket(t, aliceCookie2, aliceCSRF2)

	ws1, _, err := websocket.Dial(cancelCtx, wsURL, &websocket.DialOptions{
		HTTPHeader:   http.Header{"Origin": []string{testOrigin}},
		Subprotocols: []string{realtime.SubprotocolBase, realtime.TicketSubprotocolPrefix + t1},
	})
	if err != nil {
		t.Fatalf("dial ws1: %v", err)
	}
	defer ws1.CloseNow()
	_, _, err = ws1.Read(cancelCtx) // connection.ready
	if err != nil {
		t.Fatalf("ws1 ready: %v", err)
	}

	ws2, _, err := websocket.Dial(cancelCtx, wsURL, &websocket.DialOptions{
		HTTPHeader:   http.Header{"Origin": []string{testOrigin}},
		Subprotocols: []string{realtime.SubprotocolBase, realtime.TicketSubprotocolPrefix + t2},
	})
	if err != nil {
		t.Fatalf("dial ws2: %v", err)
	}
	defer ws2.Close(websocket.StatusNormalClosure, "")
	_, _, err = ws2.Read(cancelCtx) // connection.ready
	if err != nil {
		t.Fatalf("ws2 ready: %v", err)
	}

	// Read ws1 asynchronously so the client responds promptly to the server's 4401 Close frame.
	ws1Closed := make(chan error, 1)
	go func() {
		for {
			if _, _, rErr := ws1.Read(cancelCtx); rErr != nil {
				ws1Closed <- rErr
				return
			}
		}
	}()

	// Sign out Session 1 only.
	rec = f.do(http.MethodPost, "/v1/auth/logout", "", hAlice1, aliceCookie1)
	if rec.Code != http.StatusNoContent {
		t.Fatalf("logout session 1: %d %s", rec.Code, rec.Body.String())
	}

	// Session 1 socket must close with 4401.
	err = <-ws1Closed
	if code := websocket.CloseStatus(err); code != realtime.StatusSessionEnded {
		t.Fatalf("ws1 close code = %v, want %v (4401); err=%v", code, realtime.StatusSessionEnded, err)
	}

	// Unused pre-logout ticket for Session 1 must be rejected 401.
	_, respStale, err := websocket.Dial(cancelCtx, wsURL, &websocket.DialOptions{
		HTTPHeader:   http.Header{"Origin": []string{testOrigin}},
		Subprotocols: []string{realtime.SubprotocolBase, realtime.TicketSubprotocolPrefix + staleT1},
	})
	if err == nil || respStale == nil || respStale.StatusCode != http.StatusUnauthorized {
		t.Fatalf("stale ticket after logout expected 401, got resp=%v err=%v", respStale, err)
	}

	// Session 2 stays connected and continues receiving live messages from Bob.
	rec = f.do(http.MethodPost, "/v1/conversations/"+conv.ID+"/messages",
		fmt.Sprintf(`{"clientMessageId":"%s","content":"e2e1.Still-alive-on-session-2"}`, messaging.NewUUID()), hBob, bobCookie)
	if rec.Code != http.StatusCreated {
		t.Fatalf("bob send msg: %d %s", rec.Code, rec.Body.String())
	}
	var m messaging.Message
	_ = json.Unmarshal(rec.Body.Bytes(), &m)

	deadline := time.Now().Add(3 * time.Second)
	for time.Now().Before(deadline) {
		_, raw, err := ws2.Read(cancelCtx)
		if err != nil {
			t.Fatalf("ws2 read failed after session 1 logout: %v", err)
		}
		if strings.Contains(string(raw), m.ID) {
			return
		}
	}
	t.Fatal("ws2 did not receive live message after sibling session logout")
}

func TestRealtimeSessionExpiryTerminatesOnlyExpiredSessionWith4401(t *testing.T) {
	f := newRealtimeFixtureWithHubConfig(t, realtime.HubConfig{
		SessionCheckInterval: 20 * time.Millisecond,
	})
	ctx := context.Background()

	aliceCookie1 := f.signIn(t, "alice-expire-ws@example.test")
	aliceCSRF1 := f.csrf(t, aliceCookie1)
	if _, err := f.pool.Exec(ctx, "UPDATE auth_events SET created_at = now() - interval '2 minutes' WHERE kind = 'otp_sent'"); err != nil {
		t.Fatal(err)
	}
	aliceCookie2 := f.signIn(t, "alice-expire-ws@example.test")
	aliceCSRF2 := f.csrf(t, aliceCookie2)

	wsURL := "ws" + strings.TrimPrefix(f.srv.URL, "http") + "/v1/realtime/ws"
	cancelCtx, cancel := context.WithTimeout(ctx, 5*time.Second)
	defer cancel()

	t1 := f.issueTicket(t, aliceCookie1, aliceCSRF1)
	t2 := f.issueTicket(t, aliceCookie2, aliceCSRF2)

	ws1, _, err := websocket.Dial(cancelCtx, wsURL, &websocket.DialOptions{
		HTTPHeader:   http.Header{"Origin": []string{testOrigin}},
		Subprotocols: []string{realtime.SubprotocolBase, realtime.TicketSubprotocolPrefix + t1},
	})
	if err != nil {
		t.Fatalf("dial ws1: %v", err)
	}
	defer ws1.CloseNow()
	_, _, err = ws1.Read(cancelCtx)
	if err != nil {
		t.Fatalf("ws1 ready: %v", err)
	}

	ws2, _, err := websocket.Dial(cancelCtx, wsURL, &websocket.DialOptions{
		HTTPHeader:   http.Header{"Origin": []string{testOrigin}},
		Subprotocols: []string{realtime.SubprotocolBase, realtime.TicketSubprotocolPrefix + t2},
	})
	if err != nil {
		t.Fatalf("dial ws2: %v", err)
	}
	defer ws2.Close(websocket.StatusNormalClosure, "")
	_, _, err = ws2.Read(cancelCtx)
	if err != nil {
		t.Fatalf("ws2 ready: %v", err)
	}

	// Expire Session 1 in PostgreSQL via its ticket/session token hash match.
	sess1, err := f.auth.ValidateSession(cancelCtx, aliceCookie1.Value)
	if err != nil {
		t.Fatal(err)
	}
	if _, err := f.pool.Exec(cancelCtx, "UPDATE sessions SET idle_expires_at = now() - interval '1 second' WHERE id = $1", sess1.ID); err != nil {
		t.Fatal(err)
	}

	for {
		_, _, err = ws1.Read(cancelCtx)
		if err != nil {
			if code := websocket.CloseStatus(err); code != realtime.StatusSessionEnded {
				t.Fatalf("expired ws1 close code = %v, want %v (4401); err=%v", code, realtime.StatusSessionEnded, err)
			}
			break
		}
	}

	// Session 2 must still answer ping/pong.
	if err := ws2.Write(cancelCtx, websocket.MessageText, []byte(`{"v":1,"id":"`+messaging.NewUUID()+`","type":"ping","timestamp":"2026-11-27T00:00:00Z","payload":{}}`)); err != nil {
		t.Fatalf("ws2 ping write: %v", err)
	}
	_, raw, err := ws2.Read(cancelCtx)
	if err != nil || !strings.Contains(string(raw), `"type":"pong"`) {
		t.Fatalf("ws2 pong expected, got %q err=%v", string(raw), err)
	}
}
