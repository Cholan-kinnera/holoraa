package httpapi

import (
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"testing"

	"github.com/Cholan-kinnera/holoraa/backend/internal/objectstore"
)

func TestHoloshotRoutes(t *testing.T) {
	f := newRealtimeFixture(t) // file routes need the realtime parts
	doc := loadContract(t)
	// Stands in for R2: every object is there, 100 bytes long.
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
		w.Header().Set("Content-Length", "100")
	}))
	defer srv.Close()

	alice, bob := f.signIn(t, "shot-a@example.test"), f.signIn(t, "shot-b@example.test")
	write := func(cookie *http.Cookie) map[string]string {
		return map[string]string{"Origin": testOrigin, "Content-Type": jsonCT, CSRFHeader: f.csrf(t, cookie)}
	}
	for cookie, name := range map[*http.Cookie]string{alice: "s_alice", bob: "s_bob"} {
		if rec := f.do(http.MethodPatch, "/v1/me", `{"username":"`+name+`"}`, write(cookie), cookie); rec.Code != http.StatusOK {
			t.Fatalf("username: %d %s", rec.Code, rec.Body)
		}
	}
	f.do(http.MethodPost, "/v1/users/s_bob/follow", "", write(alice), alice)
	f.do(http.MethodPost, "/v1/users/s_alice/follow", "", write(bob), bob)
	id := func(rec *httptest.ResponseRecorder) string {
		t.Helper()
		var got struct {
			ID string `json:"id"`
		}
		if err := json.Unmarshal(rec.Body.Bytes(), &got); err != nil || got.ID == "" {
			t.Fatalf("no id: %d %s", rec.Code, rec.Body)
		}
		return got.ID
	}
	chat := "/v1/conversations/" + id(f.do(http.MethodPost, "/v1/conversations/direct", `{"targetUsername":"s_bob"}`, write(alice), alice))

	const file = "11111111-1111-4111-8111-111111111111"
	const openPath = "/v1/conversations/{id}/messages/{messageId}/open"
	exchange(t, doc, http.MethodPost, openPath, chat+"/messages/"+file+"/open", f.h, "", write(bob), bob, http.StatusServiceUnavailable)
	f.msg.SetFileStore(objectstore.New(srv.URL, "files", "id", "secret"))

	if rec := f.do(http.MethodPost, chat+"/files", `{"id":"`+file+`","size":100}`, write(alice), alice); rec.Code != http.StatusCreated {
		t.Fatalf("upload link: %d %s", rec.Code, rec.Body)
	}
	const messages = "/v1/conversations/{id}/messages"
	exchange(t, doc, http.MethodPost, messages, chat+"/messages", f.h,
		`{"clientMessageId":"`+file+`","content":"e2e1.a.b","viewOnce":true}`, write(alice), alice, http.StatusBadRequest)
	open := chat + "/messages/" + id(exchange(t, doc, http.MethodPost, messages, chat+"/messages", f.h,
		`{"clientMessageId":"`+file+`","content":"e2e1.a.b","fileId":"`+file+`","viewOnce":true}`, write(alice), alice, http.StatusCreated)) + "/open"

	for _, cookie := range []*http.Cookie{alice, bob} {
		exchange(t, doc, http.MethodGet, "/v1/files/{fileId}", "/v1/files/"+file, f.h, "", nil, cookie, http.StatusNotFound)
	}
	exchange(t, doc, http.MethodPost, openPath, open, f.h, "", nil, nil, http.StatusForbidden) // no Origin
	exchange(t, doc, http.MethodPost, openPath, open, f.h, "", map[string]string{"Origin": testOrigin}, nil, http.StatusUnauthorized)
	exchange(t, doc, http.MethodPost, openPath, open, f.h, "", map[string]string{"Origin": testOrigin}, bob, http.StatusForbidden) // no CSRF token
	exchange(t, doc, http.MethodPost, openPath, open, f.h, "", write(alice), alice, http.StatusNotFound)
	if rec := exchange(t, doc, http.MethodPost, openPath, open, f.h, "", write(bob), bob, http.StatusOK); rec.Header().Get("Cache-Control") != "no-store" {
		t.Fatal("the link may be cached")
	}
	exchange(t, doc, http.MethodPost, openPath, open, f.h, "", write(bob), bob, http.StatusNotFound)
	for _, cookie := range []*http.Cookie{alice, bob} {
		exchange(t, doc, http.MethodGet, messages, chat+"/messages", f.h, "", nil, cookie, http.StatusOK)
	}
}
