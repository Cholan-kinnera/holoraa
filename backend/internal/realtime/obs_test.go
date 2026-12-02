package realtime

import (
	"bytes"
	"context"
	"encoding/json"
	"fmt"
	"log/slog"
	"strings"
	"sync"
	"testing"

	"github.com/Cholan-kinnera/holoraa/backend/internal/logging"
)

// P0.3 Slice H: the Observer's structured events and metrics.

type lockedBuf struct {
	mu sync.Mutex
	b  bytes.Buffer
}

func (l *lockedBuf) Write(p []byte) (int, error) {
	l.mu.Lock()
	defer l.mu.Unlock()
	return l.b.Write(p)
}

func (l *lockedBuf) lines() []map[string]any {
	l.mu.Lock()
	defer l.mu.Unlock()
	var out []map[string]any
	for _, ln := range strings.Split(strings.TrimSpace(l.b.String()), "\n") {
		if ln == "" {
			continue
		}
		m := map[string]any{}
		if err := json.Unmarshal([]byte(ln), &m); err != nil {
			panic(err)
		}
		out = append(out, m)
	}
	return out
}

func newTestObserver(level slog.Level) (*Observer, *lockedBuf) {
	buf := &lockedBuf{}
	return NewObserver(logging.New(buf, level)), buf
}

func TestObserverEventSchemaAndClassification(t *testing.T) {
	o, buf := newTestObserver(slog.LevelDebug)
	ctx := context.Background()

	o.Event(ctx, slog.LevelInfo, "ws.connection", "accepted", "", "conn_id", "c1", "user_conns", 2)
	o.Event(ctx, slog.LevelWarn, "ws.connection", "rejected", "connection_limit", "close_code", 1013)
	o.Event(ctx, slog.LevelError, "ws.error", "error", "service", "error", "boom")

	lines := buf.lines()
	if len(lines) != 3 {
		t.Fatalf("expected 3 lines, got %d", len(lines))
	}
	acc, rej, errl := lines[0], lines[1], lines[2]
	if acc["event"] != "ws.connection" || acc["outcome"] != "accepted" || acc["level"] != "INFO" || acc["conn_id"] != "c1" || acc["user_conns"] != float64(2) {
		t.Errorf("accepted line wrong: %v", acc)
	}
	if _, has := acc["reason"]; has {
		t.Errorf("empty reason must be omitted: %v", acc)
	}
	if rej["outcome"] != "rejected" || rej["reason"] != "connection_limit" || rej["level"] != "WARN" || rej["close_code"] != float64(1013) {
		t.Errorf("rejected line wrong: %v", rej)
	}
	if errl["level"] != "ERROR" || errl["outcome"] != "error" {
		t.Errorf("error line wrong: %v", errl)
	}

	snap := o.Snapshot()
	for k, want := range map[string]int64{
		"events_total{event=ws.connection,outcome=accepted}":                         1,
		"events_total{event=ws.connection,outcome=rejected,reason=connection_limit}": 1,
		"events_total{event=ws.error,outcome=error,reason=service}":                  1,
	} {
		if snap[k] != want {
			t.Errorf("%s = %d, want %d (snapshot %v)", k, snap[k], want, snap)
		}
	}
}

func TestObserverRedactsSensitiveKeys(t *testing.T) {
	o, buf := newTestObserver(slog.LevelDebug)
	o.Event(context.Background(), slog.LevelInfo, "x.y", "ok", "", "ws_token", "tok-123", "cookie", "sid=abc", "authorization", "Bearer z")
	raw := fmt.Sprint(buf.lines())
	for _, leak := range []string{"tok-123", "sid=abc", "Bearer z"} {
		if strings.Contains(raw, leak) {
			t.Errorf("secret %q leaked: %s", leak, raw)
		}
	}
	if !strings.Contains(raw, logging.Redacted) {
		t.Errorf("expected redaction marker: %s", raw)
	}
}

func TestObserverRepeatedFailuresAreGatedButAlwaysCounted(t *testing.T) {
	o, buf := newTestObserver(slog.LevelDebug)
	for i := 0; i < 500; i++ {
		o.Event(context.Background(), slog.LevelError, "outbox.sweep", "error", "poll")
	}
	if n := len(buf.lines()); n != 1 {
		t.Fatalf("tight loop wrote %d log lines, want 1", n)
	}
	if got := o.Snapshot()["events_total{event=outbox.sweep,outcome=error,reason=poll}"]; got != 500 {
		t.Fatalf("counter = %d, want 500", got)
	}
	// Info events (connection accepted) are not gated: each is a distinct fact.
	for i := 0; i < 5; i++ {
		o.Event(context.Background(), slog.LevelInfo, "ws.connection", "accepted", "")
	}
	if n := len(buf.lines()); n != 6 {
		t.Fatalf("info events were gated: %d lines", n)
	}
}

func TestObserverSeriesStayBounded(t *testing.T) {
	o, _ := newTestObserver(slog.LevelError)
	for i := 0; i < 5000; i++ {
		o.Event(context.Background(), slog.LevelDebug, fmt.Sprintf("e%d", i), "ok", "")
		o.Count(fmt.Sprintf("c%d", i), 1)
	}
	if n := len(o.Snapshot()); n > maxSeries+1 {
		t.Fatalf("series grew to %d, cap is %d", n, maxSeries)
	}
}

type panicHandler struct{}

func (panicHandler) Enabled(context.Context, slog.Level) bool  { return true }
func (panicHandler) Handle(context.Context, slog.Record) error { panic("logger exploded") }
func (h panicHandler) WithAttrs([]slog.Attr) slog.Handler      { return h }
func (h panicHandler) WithGroup(string) slog.Handler           { return h }

func TestObserverNeverPanicsOrBlocksCallers(t *testing.T) {
	o := NewObserver(slog.New(panicHandler{}))
	o.Event(context.Background(), slog.LevelError, "ws.error", "error", "service") // must not panic
	o.EmitMetrics(context.Background(), map[string]int64{"g": 1})
	o.Event(context.Background(), slog.LevelInfo, "after", "ok", "")
	if o.Snapshot()["events_total{event=after,outcome=ok}"] != 1 {
		t.Fatal("counting must survive a failing logger")
	}
	var nilObs *Observer
	nilObs.Event(context.Background(), slog.LevelError, "x", "y", "")
	nilObs.Count("c", 1)
	nilObs.Observe("d", 0)
	nilObs.EmitMetrics(context.Background(), nil)
	if len(nilObs.Snapshot()) != 0 {
		t.Fatal("nil observer must be inert")
	}
}

func TestObserverEmitMetricsOnlyWhenChanged(t *testing.T) {
	o, buf := newTestObserver(slog.LevelInfo)
	o.EmitMetrics(context.Background(), nil)
	if len(buf.lines()) != 0 {
		t.Fatal("an idle observer must stay quiet")
	}
	o.Event(context.Background(), slog.LevelDebug, "a", "b", "")
	o.Observe("ws_connection", 1500*1e6) // 1.5 s
	o.EmitMetrics(context.Background(), map[string]int64{"ws_active_connections": 3})
	o.EmitMetrics(context.Background(), map[string]int64{"ws_active_connections": 3}) // unchanged
	lines := buf.lines()
	if len(lines) != 1 || lines[0]["event"] != "realtime.metrics" {
		t.Fatalf("expected exactly one metrics line, got %v", lines)
	}
	m := lines[0]["metrics"].(map[string]any)
	if m["ws_active_connections"] != float64(3) || m["ws_connection_count"] != float64(1) || m["ws_connection_ms_sum"] != float64(1500) {
		t.Fatalf("metrics content wrong: %v", m)
	}
}

func TestCloseCategoryIsBounded(t *testing.T) {
	seen := map[string]bool{}
	for code := -1; code < 5000; code++ {
		seen[closeCategory(code)] = true
	}
	if len(seen) > 60 {
		t.Fatalf("close categories not bounded: %d", len(seen))
	}
	for code, want := range map[int]string{1000: "normal", 1001: "going_away", 1013: "connection_limit", 4401: "session_ended", -1: "dropped"} {
		if got := closeCategory(code); got != want {
			t.Errorf("closeCategory(%d) = %q, want %q", code, got, want)
		}
	}
}
