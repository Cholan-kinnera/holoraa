package objectstore

import (
	"context"
	"errors"
	"net/http"
	"net/http/httptest"
	"net/url"
	"strings"
	"testing"
	"time"
)

// The worked example in the AWS "Authenticating Requests: Using Query
// Parameters" documentation, with its published example keys.
func TestSignMatchesPublishedExample(t *testing.T) {
	u, err := url.Parse("https://examplebucket.s3.amazonaws.com/test.txt")
	if err != nil {
		t.Fatal(err)
	}
	got := sign(http.MethodGet, u, nil, "AKIAIOSFODNN7EXAMPLE", "wJalrXUtnFEMI/K7MDENG/bPxRfiCYEXAMPLEKEY",
		"us-east-1", 24*time.Hour, time.Date(2013, 5, 24, 0, 0, 0, 0, time.UTC))
	if want := "&X-Amz-Signature=aeeed9bbccd4d02ee5c0109b86d86835f995330da4c265957d157751f604d404"; !strings.HasSuffix(got, want) {
		t.Fatalf("got %s", got)
	}
}

func TestPutLinkBindsSizeAndMinute(t *testing.T) {
	c := New("https://acc.r2.cloudflarestorage.com", "files", "id", "very-secret")
	a, err := c.PutURL("k", 10)
	if err != nil {
		t.Fatal(err)
	}
	u, err := url.Parse(a)
	if err != nil {
		t.Fatal(err)
	}
	if q := u.Query(); q.Get("X-Amz-SignedHeaders") != "content-length;host" || q.Get("X-Amz-Expires") != "60" || u.Path != "/files/k" {
		t.Fatalf("link: %s", a)
	}
	if strings.Contains(a, "very-secret") {
		t.Fatal("secret in link")
	}
}

func TestSizeAndDelete(t *testing.T) {
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		switch {
		case strings.HasSuffix(r.URL.Path, "/gone"):
			w.WriteHeader(http.StatusNotFound)
		case strings.HasSuffix(r.URL.Path, "/bad"):
			w.WriteHeader(http.StatusForbidden)
		case r.Method == http.MethodDelete:
			w.WriteHeader(http.StatusNoContent)
		default:
			w.Header().Set("Content-Length", "42")
		}
	}))
	c := New(srv.URL, "files", "id", "very-secret")
	ctx := context.Background()
	if n, err := c.Size(ctx, "k"); err != nil || n != 42 {
		t.Fatalf("size: %d, %v", n, err)
	}
	if _, err := c.Size(ctx, "gone"); !errors.Is(err, ErrNotFound) {
		t.Fatalf("missing: %v", err)
	}
	if err := errors.Join(c.Delete(ctx, "k"), c.Delete(ctx, "gone")); err != nil {
		t.Fatal(err)
	}
	if err := c.Delete(ctx, "bad"); err == nil {
		t.Fatal("refused delete passed")
	}
	srv.Close()
	if _, err := c.Size(ctx, "k"); err == nil || strings.Contains(err.Error(), "X-Amz") {
		t.Fatalf("error must not hold the link: %v", err)
	}
}
