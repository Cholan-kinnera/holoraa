package httpapi

import (
	"context"
	"crypto/ecdsa"
	"crypto/elliptic"
	"crypto/sha256"
	"encoding/base64"
	"encoding/json"
	"io"
	"math/big"
	"net/http"
	"strings"
	"testing"
	"time"

	"github.com/coder/websocket"

	"github.com/Cholan-kinnera/holoraa/backend/internal/messaging"
	"github.com/Cholan-kinnera/holoraa/backend/internal/realtime"
)

func TestPushSubscribeDeliverAndStop(t *testing.T) {
	f := newRealtimeFixture(t)
	alice, bob := f.signIn(t, "push-a@example.test"), f.signIn(t, "push-b@example.test")
	write := func(cookie *http.Cookie) map[string]string {
		return map[string]string{"Origin": testOrigin, "Content-Type": jsonCT, CSRFHeader: f.csrf(t, cookie)}
	}
	aliceH, bobH := write(alice), write(bob)
	f.do(http.MethodPatch, "/v1/me", `{"username":"push_alice"}`, aliceH, alice)
	f.do(http.MethodPatch, "/v1/me", `{"username":"push_bob"}`, bobH, bob)
	f.do(http.MethodPost, "/v1/users/push_bob/follow", "", aliceH, alice)
	f.do(http.MethodPost, "/v1/users/push_alice/follow", "", bobH, bob)
	rec := f.do(http.MethodPost, "/v1/conversations/direct", `{"targetUsername":"push_bob"}`, aliceH, alice)
	var conv messaging.Conversation
	if err := json.Unmarshal(rec.Body.Bytes(), &conv); err != nil || rec.Code >= 300 {
		t.Fatalf("direct chat: %d %s", rec.Code, rec.Body)
	}

	const endpoint = "https://fcm.googleapis.com/fcm/send/bob-browser"
	body := `{"endpoint":"` + endpoint + `"}`
	call := func(method, body string, headers map[string]string, cookie *http.Cookie, want int) {
		t.Helper()
		if rec := f.do(method, "/v1/me/push", body, headers, cookie); rec.Code != want {
			t.Fatalf("%s %s: %d, want %d: %s", method, body, rec.Code, want, rec.Body)
		}
	}
	count := func() (n int) {
		t.Helper()
		if err := f.pool.QueryRow(t.Context(), "SELECT count(*) FROM push_subscriptions").Scan(&n); err != nil {
			t.Fatal(err)
		}
		return n
	}
	send := func() {
		t.Helper()
		rec := f.do(http.MethodPost, "/v1/conversations/"+conv.ID+"/messages",
			`{"clientMessageId":"`+messaging.NewUUID()+`","content":"e2e1.hello"}`, aliceH, alice)
		if rec.Code != http.StatusCreated {
			t.Fatalf("send: %d %s", rec.Code, rec.Body)
		}
		f.push.Wait()
	}

	if rec := f.do(http.MethodGet, "/v1/push/key", "", nil, nil); rec.Code != http.StatusUnauthorized {
		t.Fatalf("key without session: %d", rec.Code)
	}
	call(http.MethodPut, body, map[string]string{"Origin": testOrigin, "Content-Type": jsonCT}, bob, http.StatusForbidden)
	call(http.MethodPut, body, map[string]string{"Content-Type": jsonCT, CSRFHeader: bobH[CSRFHeader]}, bob, http.StatusForbidden)
	call(http.MethodPut, `{"endpoint":"https://evil.example.test/x"}`, bobH, bob, http.StatusBadRequest)
	call(http.MethodPut, body, bobH, bob, http.StatusNoContent)
	call(http.MethodDelete, body, aliceH, alice, http.StatusNoContent)
	if count() != 1 {
		t.Fatal("someone else removed the subscription")
	}
	call(http.MethodDelete, body, map[string]string{"Origin": testOrigin, "Content-Type": jsonCT}, bob, http.StatusForbidden)

	// Online: nothing is sent.
	ticket := f.issueTicket(t, bob, bobH[CSRFHeader])
	ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
	defer cancel()
	conn, _, err := websocket.Dial(ctx, "ws"+strings.TrimPrefix(f.srv.URL, "http")+"/v1/realtime/ws", &websocket.DialOptions{
		HTTPHeader:   http.Header{"Origin": []string{testOrigin}},
		Subprotocols: []string{realtime.SubprotocolBase, realtime.TicketSubprotocolPrefix + ticket},
	})
	if err != nil {
		t.Fatal(err)
	}
	if _, _, err := conn.Read(ctx); err != nil { // connection.ready
		t.Fatal(err)
	}
	send()
	if n := len(f.pushed.requests()); n != 0 {
		t.Fatalf("an online recipient got %d pushes", n)
	}
	closed := conn.CloseRead(ctx)
	_ = conn.Close(websocket.StatusNormalClosure, "")
	<-closed.Done()
	var bobID string
	if err := f.pool.QueryRow(t.Context(), "SELECT id::text FROM users WHERE username = 'push_bob'").Scan(&bobID); err != nil {
		t.Fatal(err)
	}
	for deadline := time.Now().Add(5 * time.Second); f.hub.UserConnectionCount(bobID) != 0; time.Sleep(10 * time.Millisecond) {
		if time.Now().After(deadline) {
			t.Fatal("the socket did not close")
		}
	}

	// Muted: nothing is sent, and the throttle is not used up.
	prefs := "/v1/conversations/" + conv.ID + "/preferences"
	mute := func(body string, headers map[string]string, cookie *http.Cookie, want int) {
		t.Helper()
		if rec := f.do(http.MethodPut, prefs, body, headers, cookie); rec.Code != want {
			t.Fatalf("preferences %s: %d, want %d: %s", body, rec.Code, want, rec.Body)
		}
	}
	const muted, unmuted = `{"pinned":false,"muted":true}`, `{"pinned":false,"muted":false}`
	mute(muted, map[string]string{"Origin": testOrigin, "Content-Type": jsonCT}, bob, http.StatusForbidden)
	mute(muted, map[string]string{"Content-Type": jsonCT, CSRFHeader: bobH[CSRFHeader]}, bob, http.StatusForbidden)
	mute(`{}`, bobH, bob, http.StatusBadRequest)
	eve := f.signIn(t, "push-e@example.test")
	mute(muted, write(eve), eve, http.StatusNotFound)
	mute(muted, bobH, bob, http.StatusNoContent)
	send()
	if n := len(f.pushed.requests()); n != 0 {
		t.Fatalf("a muted recipient got %d pushes", n)
	}
	mute(unmuted, bobH, bob, http.StatusNoContent)

	// Offline: one push, then throttled.
	send()
	send()
	got := f.pushed.requests()
	if len(got) != 1 {
		t.Fatalf("pushes = %d, want 1", len(got))
	}
	req := got[0]
	if req.Method != http.MethodPost || req.URL.String() != endpoint || req.Header.Get("TTL") == "" || req.Header.Get("Urgency") != "high" {
		t.Fatalf("request: %s %s %v", req.Method, req.URL, req.Header)
	}
	if req.Body != nil {
		if b, _ := io.ReadAll(req.Body); len(b) != 0 {
			t.Fatalf("payload: %q", b)
		}
	}

	// The token verifies with the published key.
	rec = f.do(http.MethodGet, "/v1/push/key", "", nil, bob)
	var key struct {
		PublicKey string `json:"publicKey"`
	}
	if err := json.Unmarshal(rec.Body.Bytes(), &key); err != nil || rec.Code != http.StatusOK {
		t.Fatalf("key: %d %s", rec.Code, rec.Body)
	}
	token, k, ok := strings.Cut(strings.TrimPrefix(req.Header.Get("Authorization"), "vapid t="), ", k=")
	if !ok || k != key.PublicKey {
		t.Fatalf("authorization: %q", req.Header.Get("Authorization"))
	}
	b64 := func(s string) []byte {
		b, err := base64.RawURLEncoding.DecodeString(s)
		if err != nil {
			t.Fatal(err)
		}
		return b
	}
	public, err := ecdsa.ParseUncompressedPublicKey(elliptic.P256(), b64(key.PublicKey))
	if err != nil {
		t.Fatal(err)
	}
	parts := strings.Split(token, ".")
	if len(parts) != 3 {
		t.Fatalf("token: %q", token)
	}
	sig := b64(parts[2])
	digest := sha256.Sum256([]byte(parts[0] + "." + parts[1]))
	if len(sig) != 64 || !ecdsa.Verify(public, digest[:], new(big.Int).SetBytes(sig[:32]), new(big.Int).SetBytes(sig[32:])) {
		t.Fatal("the signature does not verify")
	}
	var claims struct {
		Aud string `json:"aud"`
		Sub string `json:"sub"`
		Exp int64  `json:"exp"`
	}
	if err := json.Unmarshal(b64(parts[1]), &claims); err != nil {
		t.Fatal(err)
	}
	if left := time.Until(time.Unix(claims.Exp, 0)); claims.Aud != "https://fcm.googleapis.com" || claims.Sub != testOrigin || left <= 0 || left > 12*time.Hour {
		t.Fatalf("claims: %+v", claims)
	}

	// A shared browser moves to the new user, and each keeps at most ten.
	call(http.MethodPut, body, aliceH, alice, http.StatusNoContent)
	call(http.MethodDelete, body, bobH, bob, http.StatusNoContent)
	if count() != 1 {
		t.Fatal("the previous owner removed a moved subscription")
	}
	for i := range 11 {
		call(http.MethodPut, `{"endpoint":"`+endpoint+strings.Repeat("x", i+1)+`"}`, aliceH, alice, http.StatusNoContent)
	}
	if n := count(); n != 10 {
		t.Fatalf("subscriptions = %d, want 10", n)
	}
	call(http.MethodPut, body, bobH, bob, http.StatusNoContent)

	// A gone subscription is removed.
	f.pushed.setStatus(http.StatusGone)
	before := count()
	f.push.Notify(bobID, "gone")
	f.push.Wait()
	if len(f.pushed.requests()) != 2 || count() != before-1 {
		t.Fatalf("410: requests %d, rows %d of %d", len(f.pushed.requests()), count(), before)
	}

	// Signing out stops delivery.
	call(http.MethodPut, body, bobH, bob, http.StatusNoContent)
	if rec := f.do(http.MethodPost, "/v1/auth/logout", "", bobH, bob); rec.Code != http.StatusNoContent {
		t.Fatalf("logout: %d", rec.Code)
	}
	f.push.Notify(bobID, "signed-out")
	f.push.Wait()
	if n := len(f.pushed.requests()); n != 2 {
		t.Fatalf("a signed-out browser got a push: %d requests", n)
	}
}
