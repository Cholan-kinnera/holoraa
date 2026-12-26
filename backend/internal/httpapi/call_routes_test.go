package httpapi

import (
	"context"
	"encoding/json"
	"io"
	"net/http"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/coder/websocket"

	"github.com/Cholan-kinnera/holoraa/backend/internal/messaging"
	"github.com/Cholan-kinnera/holoraa/backend/internal/realtime"
	"github.com/Cholan-kinnera/holoraa/backend/internal/turn"
)

type fakeRelay struct {
	mu    sync.Mutex
	paths []string
}

func (f *fakeRelay) RoundTrip(r *http.Request) (*http.Response, error) {
	f.mu.Lock()
	defer f.mu.Unlock()
	f.paths = append(f.paths, r.URL.EscapedPath())
	res := &http.Response{StatusCode: http.StatusUnauthorized, Body: http.NoBody, Header: http.Header{}}
	if r.Header.Get("Authorization") != "Bearer relay-token" || r.URL.Host != "rtc.live.cloudflare.com" {
		return res, nil
	}
	if strings.HasSuffix(r.URL.Path, "/revoke") {
		res.StatusCode = http.StatusNoContent
		return res, nil
	}
	res.StatusCode = http.StatusCreated
	res.Body = io.NopCloser(strings.NewReader(`{"iceServers":[
		{"urls":["stun:stun.cloudflare.com:3478","stun:stun.cloudflare.com:53"]},
		{"urls":["turn:turn.cloudflare.com:3478?transport=udp","turn:turn.cloudflare.com:53?transport=udp","turns:turn.cloudflare.com:5349?transport=tcp"],"username":"user/1","credential":"secret"}]}`))
	return res, nil
}

func (f *fakeRelay) revoked() (n int) {
	f.mu.Lock()
	defer f.mu.Unlock()
	for _, p := range f.paths {
		if p == "/v1/turn/keys/key-id/credentials/user%2F1/revoke" {
			n++
		}
	}
	return n
}

func TestCallICECredentials(t *testing.T) {
	relay := &fakeRelay{}
	f := newRealtimeFixtureWithHubConfig(t, realtime.HubConfig{CallsEnabled: true, Turn: turn.New("key-id", "relay-token", relay)})
	alice, bob, eve := f.signIn(t, "call-a@example.test"), f.signIn(t, "call-b@example.test"), f.signIn(t, "call-e@example.test")
	write := func(cookie *http.Cookie) map[string]string {
		return map[string]string{"Origin": testOrigin, "Content-Type": jsonCT, CSRFHeader: f.csrf(t, cookie)}
	}
	aliceH, bobH, eveH := write(alice), write(bob), write(eve)
	f.do(http.MethodPatch, "/v1/me", `{"username":"call_alice"}`, aliceH, alice)
	f.do(http.MethodPatch, "/v1/me", `{"username":"call_bob"}`, bobH, bob)
	f.do(http.MethodPost, "/v1/users/call_bob/follow", "", aliceH, alice)
	f.do(http.MethodPost, "/v1/users/call_alice/follow", "", bobH, bob)
	rec := f.do(http.MethodPost, "/v1/conversations/direct", `{"targetUsername":"call_bob"}`, aliceH, alice)
	var conv messaging.Conversation
	if err := json.Unmarshal(rec.Body.Bytes(), &conv); err != nil || rec.Code >= 300 {
		t.Fatalf("direct chat: %d %s", rec.Code, rec.Body)
	}

	if rec := f.do(http.MethodGet, "/v1/calls/config", "", nil, nil); rec.Code != http.StatusUnauthorized {
		t.Fatalf("config without session: %d", rec.Code)
	}
	if rec := f.do(http.MethodGet, "/v1/calls/config", "", nil, alice); rec.Code != http.StatusOK || strings.TrimSpace(rec.Body.String()) != `{"enabled":true}` {
		t.Fatalf("config: %d %s", rec.Code, rec.Body)
	}

	ctx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
	defer cancel()
	dial := func(cookie *http.Cookie, headers map[string]string) *websocket.Conn {
		t.Helper()
		ticket := f.issueTicket(t, cookie, headers[CSRFHeader])
		conn, _, err := websocket.Dial(ctx, "ws"+strings.TrimPrefix(f.srv.URL, "http")+"/v1/realtime/ws", &websocket.DialOptions{
			HTTPHeader:   http.Header{"Origin": []string{testOrigin}},
			Subprotocols: []string{realtime.SubprotocolBase, realtime.TicketSubprotocolPrefix + ticket},
		})
		if err != nil {
			t.Fatal(err)
		}
		t.Cleanup(func() { _ = conn.CloseNow() })
		return conn
	}
	callID := messaging.NewUUID()
	send := func(conn *websocket.Conn, kind string) {
		t.Helper()
		frame := `{"v":1,"type":"call.signal","payload":{"conversationId":"` + conv.ID + `","callId":"` + callID + `","kind":"` + kind + `"}}`
		if err := conn.Write(ctx, websocket.MessageText, []byte(frame)); err != nil {
			t.Fatal(err)
		}
	}
	await := func(conn *websocket.Conn, kind string) {
		t.Helper()
		for {
			_, data, err := conn.Read(ctx)
			if err != nil {
				t.Fatal(err)
			}
			if strings.Contains(string(data), `"kind":"`+kind+`"`) {
				return
			}
		}
	}
	a, b := dial(alice, aliceH), dial(bob, bobH)
	path := "/v1/calls/" + callID + "/ice"
	ice := func(headers map[string]string, cookie *http.Cookie, want int) string {
		t.Helper()
		rec := f.do(http.MethodPost, path, "", headers, cookie)
		if rec.Code != want {
			t.Fatalf("ice: %d, want %d: %s", rec.Code, want, rec.Body)
		}
		return rec.Body.String()
	}

	ice(aliceH, alice, http.StatusNotFound)
	send(a, "invite")
	await(b, "invite")
	ice(aliceH, alice, http.StatusNotFound) // still ringing
	send(b, "accept")
	await(a, "accept")

	ice(map[string]string{"Origin": testOrigin}, alice, http.StatusForbidden)
	ice(map[string]string{CSRFHeader: aliceH[CSRFHeader]}, alice, http.StatusForbidden)
	ice(eveH, eve, http.StatusNotFound)
	body := ice(aliceH, alice, http.StatusOK)
	want := `{"iceServers":[{"urls":["turn:turn.cloudflare.com:3478?transport=udp","turns:turn.cloudflare.com:5349?transport=tcp"],"username":"user/1","credential":"secret"}],"relayOnly":true}`
	if strings.TrimSpace(body) != want {
		t.Fatalf("ice body: %s", body)
	}
	ice(aliceH, alice, http.StatusOK)
	ice(aliceH, alice, http.StatusTooManyRequests)
	ice(bobH, bob, http.StatusOK)

	send(a, "end")
	await(b, "end")
	ice(bobH, bob, http.StatusNotFound)
	for deadline := time.Now().Add(5 * time.Second); relay.revoked() != 3; time.Sleep(10 * time.Millisecond) {
		if time.Now().After(deadline) {
			t.Fatalf("revoked %d, want 3: %v", relay.revoked(), relay.paths)
		}
	}
}
