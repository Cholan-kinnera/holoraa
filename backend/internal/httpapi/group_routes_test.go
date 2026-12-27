package httpapi

import (
	"crypto/ed25519"
	"crypto/rand"
	"encoding/base64"
	"encoding/json"
	"fmt"
	"log/slog"
	"net/http"
	"testing"

	"github.com/Cholan-kinnera/holoraa/backend/internal/health"
	"github.com/Cholan-kinnera/holoraa/backend/internal/messaging"
	"github.com/Cholan-kinnera/holoraa/backend/internal/profile"
)

func TestGroupRoutes(t *testing.T) {
	f := newAuthFixture(t)
	alice, bob := f.signIn(t, "grp-a@example.test"), f.signIn(t, "grp-b@example.test")
	log := slog.New(slog.DiscardHandler)
	msgs := messaging.NewService(f.pool)
	f.h = NewRouter(Deps{
		Log: log, Health: health.New(f.pool, 0, log), Auth: f.auth, Profiles: profile.NewRepo(f.pool), Messaging: msgs,
		Security: Security{CookieName: testCookieName, CookieSecure: true, AllowedOrigins: []string{testOrigin}},
	})
	write := func(c *http.Cookie) map[string]string {
		return map[string]string{"Origin": testOrigin, "Content-Type": jsonCT, CSRFHeader: f.csrf(t, c)}
	}
	do := func(c *http.Cookie, method, path, body string, want int) []byte {
		t.Helper()
		h := map[string]string{}
		if method != http.MethodGet {
			h = write(c)
		}
		rec := f.do(method, path, body, h, c)
		if rec.Code != want {
			t.Fatalf("%s %s: %d, want %d: %s", method, path, rec.Code, want, rec.Body)
		}
		return rec.Body.Bytes()
	}
	var ids [2]string
	for i, c := range []*http.Cookie{alice, bob} {
		var got struct {
			User struct {
				ID string `json:"id"`
			} `json:"user"`
		}
		if err := json.Unmarshal(do(c, http.MethodPatch, "/v1/me", fmt.Sprintf(`{"username":"grp_%d"}`, i), http.StatusOK), &got); err != nil {
			t.Fatal(err)
		}
		ids[i] = got.User.ID
	}
	pub, priv, err := ed25519.GenerateKey(rand.Reader)
	if err != nil {
		t.Fatal(err)
	}
	if _, err := f.pool.Exec(t.Context(), `INSERT INTO devices (user_id, identity_key, enc_key, enc_key_id, enc_key_sig) VALUES ($1, $2, $3, 1, $4)`,
		ids[0], []byte(pub), make([]byte, 32), make([]byte, 64)); err != nil {
		t.Fatal(err)
	}
	group := messaging.NewUUID()
	list := []byte(fmt.Sprintf(`{"v":1,"group":"%s","n":1,"prev":"","by":"%s","members":[["%s","admin"],["%s","member"]]}`, group, ids[0], ids[0], ids[1]))
	b64 := base64.RawURLEncoding
	roster, err := json.Marshal(messaging.SignedRoster{
		Body: string(list), IdentityKey: b64.EncodeToString(pub),
		Signature: b64.EncodeToString(ed25519.Sign(priv, append([]byte("holoraa/group/v1/roster/"), list...))),
	})
	if err != nil {
		t.Fatal(err)
	}
	base := "/v1/groups/" + group

	if rec := f.do(http.MethodPost, base+"/rosters", string(roster), map[string]string{"Origin": testOrigin, "Content-Type": jsonCT}, alice); rec.Code != http.StatusForbidden {
		t.Fatalf("no CSRF token: %d", rec.Code)
	}
	if rec := f.do(http.MethodGet, "/v1/groups", "", nil, nil); rec.Code != http.StatusUnauthorized {
		t.Fatalf("signed out: %d", rec.Code)
	}
	do(bob, http.MethodPost, base+"/rosters", string(roster), http.StatusBadRequest) // Alice's list, sent by Bob
	do(alice, http.MethodPost, base+"/rosters", string(roster), http.StatusNoContent)
	do(alice, http.MethodPost, base+"/rosters", string(roster), http.StatusNoContent)
	card := `{"clientId":"` + messaging.NewUUID() + `","content":"e2e1.aGVhZGVy.Ym9keQ"}`
	do(alice, http.MethodPut, base+"/card", card, http.StatusNoContent)
	do(alice, http.MethodPut, base+"/card", card, http.StatusNoContent) // a retry
	do(alice, http.MethodPut, base+"/card", `{"clientId":"`+messaging.NewUUID()+`","replaces":"`+messaging.NewUUID()+`","content":"e2e1.aGVhZGVy.Ym9keQ"}`, http.StatusConflict)
	do(alice, http.MethodPut, base+"/card", `{"clientId":"`+messaging.NewUUID()+`","content":"My group"}`, http.StatusBadRequest)
	do(bob, http.MethodPut, base+"/card", card, http.StatusNotFound) // only invited

	var got messaging.Group
	if err := json.Unmarshal(do(bob, http.MethodGet, base, "", http.StatusOK), &got); err != nil || got.State != "invited" || got.Card != nil {
		t.Fatalf("invitation: %v %+v", err, got)
	}
	do(bob, http.MethodPost, base+"/join", "", http.StatusNoContent)
	if err := json.Unmarshal(do(bob, http.MethodGet, base, "", http.StatusOK), &got); err != nil || got.State != "active" || got.Card == nil {
		t.Fatalf("after joining: %v %+v", err, got)
	}
	do(alice, http.MethodPost, base+"/leave", "", http.StatusConflict)
	do(bob, http.MethodGet, base+"/rosters?after=0", "", http.StatusOK)
	do(bob, http.MethodGet, base+"/rosters?after=x", "", http.StatusBadRequest)
	do(bob, http.MethodPost, base+"/leave", "", http.StatusNoContent)
	do(bob, http.MethodGet, base, "", http.StatusNotFound)
	do(alice, http.MethodPost, base+"/leave", "", http.StatusNoContent)
	do(alice, http.MethodGet, "/v1/groups/not-an-id", "", http.StatusBadRequest)
}
