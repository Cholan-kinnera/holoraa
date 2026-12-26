package httpapi

import (
	"net/http"
	"strings"
	"testing"
)

func TestPasswordRoutes(t *testing.T) {
	doc := loadContract(t)
	f := newAuthFixture(t)
	cookie := f.signIn(t, "routes-pw@example.test")
	csrf := f.csrf(t, cookie)
	plain := map[string]string{"Origin": testOrigin, "Content-Type": jsonCT}
	write := map[string]string{"Origin": testOrigin, "Content-Type": jsonCT, CSRFHeader: csrf}
	set := `{"password":"correct horse battery"}`

	if rec := f.do(http.MethodPut, "/v1/me/password", set, plain, cookie); rec.Code != http.StatusForbidden {
		t.Fatalf("no CSRF: %d", rec.Code)
	}
	if rec := f.do(http.MethodPut, "/v1/me/password", set, map[string]string{"Content-Type": jsonCT, CSRFHeader: csrf}, cookie); rec.Code != http.StatusForbidden {
		t.Fatalf("no origin: %d", rec.Code)
	}
	if rec := f.do(http.MethodPost, "/v1/auth/password/sign-in", `{}`, map[string]string{"Content-Type": jsonCT}, nil); rec.Code != http.StatusForbidden {
		t.Fatalf("sign-in without origin: %d", rec.Code)
	}
	exchange(t, doc, http.MethodPut, "/v1/me/password", "/v1/me/password", f.h, set, write, cookie, http.StatusNoContent)
	rec := exchange(t, doc, http.MethodPut, "/v1/me/password", "/v1/me/password", f.h, set, write, cookie, http.StatusForbidden)
	if !strings.Contains(rec.Body.String(), "Sign in with an email code again") {
		t.Fatalf("detail: %s", rec.Body.String())
	}

	signIn := `{"identifier":"routes-pw@example.test","password":"correct horse battery"}`
	rec = exchange(t, doc, http.MethodPost, "/v1/auth/password/sign-in", "/v1/auth/password/sign-in", f.h, signIn, plain, nil, http.StatusOK)
	if len(rec.Result().Cookies()) != 1 || rec.Result().Cookies()[0].Name != testCookieName {
		t.Fatal("no session cookie")
	}
	exchange(t, doc, http.MethodPost, "/v1/auth/password/sign-in", "/v1/auth/password/sign-in", f.h,
		`{"identifier":"routes-pw@example.test","password":"nope"}`, plain, nil, http.StatusUnauthorized)

	rec = f.do(http.MethodGet, "/v1/auth/session", "", nil, cookie)
	if !strings.Contains(rec.Body.String(), `"hasPassword":true,"canSetPassword":false`) {
		t.Fatalf("session: %s", rec.Body.String())
	}
	if strings.Contains(f.logs.String(), "correct horse") {
		t.Fatal("a password was logged")
	}
}
