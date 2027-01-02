package messaging_test

import (
	"context"
	"errors"
	"io"
	"net/http"
	"net/http/httptest"
	"strconv"
	"strings"
	"sync"
	"testing"

	"github.com/Cholan-kinnera/holoraa/backend/internal/messaging"
	"github.com/Cholan-kinnera/holoraa/backend/internal/objectstore"
	"github.com/Cholan-kinnera/holoraa/backend/internal/testdb"
)

// bucket stands in for R2. It does not check signatures; objectstore tests do.
type bucket struct {
	mu   sync.Mutex
	objs map[string][]byte
	down bool
}

func (b *bucket) ServeHTTP(w http.ResponseWriter, r *http.Request) {
	b.mu.Lock()
	defer b.mu.Unlock()
	key := strings.TrimPrefix(r.URL.Path, "/files/")
	switch r.Method {
	case http.MethodPut:
		b.objs[key], _ = io.ReadAll(r.Body)
	case http.MethodDelete:
		if b.down {
			w.WriteHeader(http.StatusServiceUnavailable)
			return
		}
		delete(b.objs, key)
		w.WriteHeader(http.StatusNoContent)
	default:
		obj, ok := b.objs[key]
		if !ok {
			w.WriteHeader(http.StatusNotFound)
			return
		}
		w.Header().Set("Content-Length", strconv.Itoa(len(obj)))
	}
}

func (b *bucket) has(id string) bool {
	b.mu.Lock()
	defer b.mu.Unlock()
	_, ok := b.objs[id]
	return ok
}

func TestFiles(t *testing.T) {
	pool := testdb.Pool(t)
	svc := messaging.NewService(pool)
	ctx := context.Background()
	if _, err := svc.CreateFile(ctx, "", "", "", 1); !errors.Is(err, messaging.ErrFilesOff) {
		t.Fatalf("off: %v", err)
	}
	store := &bucket{objs: map[string][]byte{}}
	srv := httptest.NewServer(store)
	defer srv.Close()
	svc.SetFileStore(objectstore.New(srv.URL, "files", "id", "secret"))

	alice := createTestUser(t, pool, "alice_files")
	bob := createTestUser(t, pool, "bob_files")
	eve := createTestUser(t, pool, "eve_files")
	followUser(t, pool, alice, bob)
	followUser(t, pool, bob, alice)
	conv, _, err := svc.GetOrCreateDirectConversation(ctx, alice, "bob_files")
	if err != nil {
		t.Fatal(err)
	}
	pending, _, err := svc.GetOrCreateDirectConversation(ctx, eve, "bob_files")
	if err != nil {
		t.Fatal(err)
	}
	var invalid *messaging.ValidationError
	exec := func(sql string, args ...any) {
		t.Helper()
		if _, err := pool.Exec(ctx, sql, args...); err != nil {
			t.Fatal(err)
		}
	}
	upload := func(n int) string {
		t.Helper()
		id := messaging.NewUUID()
		link, err := svc.CreateFile(ctx, alice, conv.ID, id, 100)
		if err != nil {
			t.Fatal(err)
		}
		if n > 0 {
			req, err := http.NewRequest(http.MethodPut, link, strings.NewReader(strings.Repeat("x", n)))
			if err != nil {
				t.Fatal(err)
			}
			res, err := http.DefaultClient.Do(req)
			if err != nil {
				t.Fatal(err)
			}
			_ = res.Body.Close()
		}
		return id
	}
	send := func(userID, clientID, fileID string) (messaging.Message, error) {
		return svc.SendFileMessage(ctx, userID, conv.ID, clientID, "e2e1.file", fileID, false, false)
	}
	sweep := func() {
		t.Helper()
		if err := svc.SweepFiles(ctx); err != nil {
			t.Fatal(err)
		}
	}

	// Who may upload, and how much.
	if _, err := svc.CreateFile(ctx, eve, conv.ID, messaging.NewUUID(), 1); !errors.Is(err, messaging.ErrNotFound) {
		t.Fatalf("outsider upload: %v", err)
	}
	if _, err := svc.CreateFile(ctx, eve, pending.ID, messaging.NewUUID(), 1); !errors.Is(err, messaging.ErrForbidden) {
		t.Fatalf("upload to a request: %v", err)
	}
	for _, size := range []int64{0, -1, messaging.MaxFileBytes + 1} {
		if _, err := svc.CreateFile(ctx, alice, conv.ID, messaging.NewUUID(), size); !errors.As(err, &invalid) {
			t.Fatalf("size %d: %v", size, err)
		}
	}

	// Only my own, fully uploaded file can be sent, once.
	if _, err := send(alice, messaging.NewUUID(), upload(0)); !errors.As(err, &invalid) {
		t.Fatalf("never uploaded: %v", err)
	}
	if _, err := send(alice, messaging.NewUUID(), upload(101)); !errors.As(err, &invalid) {
		t.Fatalf("wrong size: %v", err)
	}
	file := upload(100)
	if _, err := svc.CreateFile(ctx, alice, conv.ID, file, 100); err != nil {
		t.Fatalf("retry of an upload: %v", err)
	}
	if _, err := svc.CreateFile(ctx, bob, conv.ID, file, 100); !errors.As(err, &invalid) {
		t.Fatalf("taking over an upload: %v", err)
	}
	if _, err := send(bob, messaging.NewUUID(), file); !errors.As(err, &invalid) {
		t.Fatalf("someone else's file: %v", err)
	}
	if _, err := svc.FileLink(ctx, alice, file); !errors.Is(err, messaging.ErrNotFound) {
		t.Fatalf("link before sending: %v", err)
	}
	clientID := messaging.NewUUID()
	msg, err := send(alice, clientID, file)
	if err != nil {
		t.Fatal(err)
	}
	if again, err := send(alice, clientID, file); err != nil || again.ID != msg.ID {
		t.Fatalf("repeated request: %v", err)
	}
	if _, err := send(alice, messaging.NewUUID(), file); !errors.As(err, &invalid) {
		t.Fatalf("sent twice: %v", err)
	}

	if _, err := svc.CreateFile(ctx, alice, conv.ID, file, 100); !errors.As(err, &invalid) {
		t.Fatalf("new link to a sent file: %v", err)
	}

	// Who may read.
	for _, user := range []string{alice, bob} {
		if _, err := svc.FileLink(ctx, user, file); err != nil {
			t.Fatal(err)
		}
	}
	if _, err := svc.FileLink(ctx, eve, file); !errors.Is(err, messaging.ErrNotFound) {
		t.Fatalf("outsider link: %v", err)
	}

	// Deleting the message ends reading at once; the object goes when no upload
	// link can still be open.
	if err := svc.DeleteMessage(ctx, alice, conv.ID, msg.ID); err != nil {
		t.Fatal(err)
	}
	if _, err := svc.FileLink(ctx, bob, file); !errors.Is(err, messaging.ErrNotFound) {
		t.Fatalf("link after delete: %v", err)
	}
	sweep()
	if !store.has(file) {
		t.Fatal("deleted while its upload link may work")
	}
	exec("UPDATE files SET created_at = now() - interval '11 minutes' WHERE id = $1", file)
	unsent := upload(100)
	exec("UPDATE files SET created_at = now() - interval '11 minutes' WHERE id = $1", unsent)
	sweep()
	store.mu.Lock()
	store.down = true
	store.mu.Unlock()
	exec("UPDATE files SET created_at = now() - interval '61 minutes' WHERE id = $1", unsent)
	if err := svc.SweepFiles(ctx); err == nil {
		t.Fatal("a failed delete passed")
	}
	// Claimed by the sweep: a late retry can neither send nor upload it.
	if _, err := send(alice, messaging.NewUUID(), unsent); !errors.As(err, &invalid) {
		t.Fatalf("sent while being deleted: %v", err)
	}
	if _, err := svc.CreateFile(ctx, alice, conv.ID, unsent, 100); !errors.As(err, &invalid) {
		t.Fatalf("uploaded while being deleted: %v", err)
	}
	store.mu.Lock()
	store.down = false
	store.mu.Unlock()
	if store.has(file) || !store.has(unsent) {
		t.Fatal("sent file should be gone, unsent one still waiting")
	}

	sweep()
	if store.has(unsent) {
		t.Fatal("the next sweep should finish the job")
	}

	// 30 days, unless kept.
	old, kept := upload(100), upload(100)
	oldMsg, err := send(alice, messaging.NewUUID(), old)
	if err != nil {
		t.Fatal(err)
	}
	keptMsg, err := send(alice, messaging.NewUUID(), kept)
	if err != nil {
		t.Fatal(err)
	}
	if err := svc.Keep(ctx, bob, conv.ID, keptMsg.ID); err != nil {
		t.Fatal(err)
	}
	exec("UPDATE files SET created_at = now() - interval '31 days' WHERE id = ANY($1::uuid[])", []string{old, kept})
	exec("UPDATE messages SET created_at = now() - interval '31 days' WHERE id = ANY($1::uuid[])", []string{oldMsg.ID, keptMsg.ID})
	sweep()
	if store.has(old) || !store.has(kept) {
		t.Fatal("30 days: the old one should be gone and the kept one stay")
	}

	// Space.
	waiting := upload(0)
	exec("UPDATE files SET size = $1 WHERE id = $2", 300<<20-150, kept)
	exec("DELETE FROM files WHERE user_id = $1 AND id <> ALL($2::uuid[])", alice, []string{kept, waiting})
	if _, err := svc.CreateFile(ctx, alice, conv.ID, waiting, 100); err != nil {
		t.Fatalf("a retry already has its space: %v", err)
	}
	if _, err := svc.CreateFile(ctx, alice, conv.ID, messaging.NewUUID(), 100); !errors.Is(err, messaging.ErrFileSpace) {
		t.Fatalf("own space: %v", err)
	}
	if _, err := svc.CreateFile(ctx, bob, conv.ID, messaging.NewUUID(), 100); err != nil {
		t.Fatalf("someone else's space: %v", err)
	}
	exec("INSERT INTO files (id, size) SELECT gen_random_uuid(), 2147483647 FROM generate_series(1, 4)")
	if _, err := svc.CreateFile(ctx, bob, conv.ID, messaging.NewUUID(), 100); !errors.Is(err, messaging.ErrFileSpace) {
		t.Fatalf("everyone's space: %v", err)
	}
	exec("DELETE FROM files WHERE user_id IS NULL")

	// An account that goes takes its files along.
	exec("DELETE FROM users WHERE id = $1", alice)
	sweep()
	if store.has(kept) {
		t.Fatal("file outlived the account")
	}
	exec("DELETE FROM files")
}
