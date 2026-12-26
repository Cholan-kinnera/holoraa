package httpapi

import (
	"bytes"
	"encoding/json"
	"image"
	"image/jpeg"
	"net/http"
	"strings"
	"testing"
)

func TestAvatarUploadServeAndRemove(t *testing.T) {
	f := newAuthFixture(t)
	cookie := f.signIn(t, "avatar@example.test")

	var session struct {
		CSRFToken string `json:"csrfToken"`
	}
	rec := f.do(http.MethodGet, "/v1/auth/session", "", nil, cookie)
	if err := json.Unmarshal(rec.Body.Bytes(), &session); err != nil {
		t.Fatal(err)
	}
	headers := map[string]string{"Origin": testOrigin, "X-CSRF-Token": session.CSRFToken, "Content-Type": "image/jpeg"}

	var picture bytes.Buffer
	if err := jpeg.Encode(&picture, image.NewRGBA(image.Rect(0, 0, 64, 64)), nil); err != nil {
		t.Fatal(err)
	}

	noCSRF := map[string]string{"Origin": testOrigin, "Content-Type": "image/jpeg"}
	if rec := f.do(http.MethodPut, "/v1/me/avatar", picture.String(), noCSRF, cookie); rec.Code != http.StatusForbidden {
		t.Fatalf("upload without CSRF token: %d, want 403", rec.Code)
	}
	if rec := f.do(http.MethodPut, "/v1/me/avatar", "<svg/>", headers, cookie); rec.Code != http.StatusBadRequest {
		t.Fatalf("upload of a non-JPEG: %d, want 400", rec.Code)
	}
	if rec := f.do(http.MethodPut, "/v1/me/avatar", strings.Repeat("a", 300<<10), headers, cookie); rec.Code != http.StatusRequestEntityTooLarge {
		t.Fatalf("oversized upload: %d, want 413", rec.Code)
	}

	rec = f.do(http.MethodPut, "/v1/me/avatar", picture.String(), headers, cookie)
	if rec.Code != http.StatusOK {
		t.Fatalf("upload: %d %s", rec.Code, rec.Body.String())
	}
	var me struct {
		User struct {
			AvatarURL string `json:"avatarUrl"`
		} `json:"user"`
	}
	if err := json.Unmarshal(rec.Body.Bytes(), &me); err != nil {
		t.Fatal(err)
	}
	id, ok := strings.CutPrefix(me.User.AvatarURL, "/avatars/u/")
	if !ok {
		t.Fatalf("avatarUrl = %q", me.User.AvatarURL)
	}

	rec = f.do(http.MethodGet, "/v1/avatars/"+id, "", nil, cookie)
	if rec.Code != http.StatusOK || rec.Header().Get("Content-Type") != "image/jpeg" {
		t.Fatalf("serve: %d %q", rec.Code, rec.Header().Get("Content-Type"))
	}
	if rec := f.do(http.MethodGet, "/v1/avatars/"+id, "", nil, nil); rec.Code != http.StatusUnauthorized {
		t.Fatalf("serve without a session: %d, want 401", rec.Code)
	}

	// Choosing a character deletes the uploaded picture.
	headers["Content-Type"] = "application/json"
	if rec := f.do(http.MethodPatch, "/v1/me", `{"avatarUrl":"/avatars/nova.svg"}`, headers, cookie); rec.Code != http.StatusOK {
		t.Fatalf("choose character: %d %s", rec.Code, rec.Body.String())
	}
	if rec := f.do(http.MethodGet, "/v1/avatars/"+id, "", nil, cookie); rec.Code != http.StatusNotFound {
		t.Fatalf("replaced upload: %d, want 404", rec.Code)
	}
}
