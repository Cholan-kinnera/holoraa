package realtime

import (
	"context"
	"log/slog"
	"strconv"
	"sync"
	"time"
)

// maxSeries bounds the number of distinct metric series. Names, outcomes and reasons are
// compile-time constants at every call site, so the real count is small; this cap only
// guarantees memory stays bounded if a future caller ever passes a dynamic value.
const maxSeries = 256

const overflowSeries = "overflow"

// repeatLogInterval is the minimum gap between two log lines for the same warn/error series.
// Counting is never suppressed, and the next line reports how many were skipped.
const repeatLogInterval = time.Second

type series struct {
	count      int64
	lastLog    time.Time
	suppressed int64
}

// Observer is the realtime package's structured logging and metrics facade. Events share one
// schema (event, outcome, reason) and every event also increments a counter keyed only by those
// three bounded values, so logs and metrics cannot drift apart. It is safe for concurrent use,
// nil-safe, and never lets a logging problem reach the caller.
//
// Callers must never put tokens, cookies, message content or other private data in attrs, and
// must not use user, session, conversation or message IDs as event, outcome or reason values.
type Observer struct {
	log *slog.Logger

	mu          sync.Mutex
	series      map[string]*series
	version     uint64 // bumped on every change; lets EmitMetrics skip unchanged snapshots
	lastEmitted uint64
}

// NewObserver returns an Observer that writes to log (slog.Default when nil).
func NewObserver(log *slog.Logger) *Observer {
	if log == nil {
		log = slog.Default()
	}
	return &Observer{log: log, series: make(map[string]*series)}
}

func (o *Observer) seriesLocked(key string) *series {
	s, ok := o.series[key]
	if ok {
		return s
	}
	if len(o.series) >= maxSeries {
		key = overflowSeries
		if s, ok = o.series[key]; ok {
			return s
		}
	}
	s = &series{}
	o.series[key] = s
	return s
}

// Count adds delta to the named counter. name must be a constant.
func (o *Observer) Count(name string, delta int64) {
	if o == nil {
		return
	}
	o.mu.Lock()
	o.seriesLocked(name).count += delta
	o.version++
	o.mu.Unlock()
}

// Observe records one duration under name as "<name>_ms_sum" and "<name>_count".
func (o *Observer) Observe(name string, d time.Duration) {
	if o == nil {
		return
	}
	o.mu.Lock()
	o.seriesLocked(name + "_ms_sum").count += d.Milliseconds()
	o.seriesLocked(name+"_count").count++
	o.version++
	o.mu.Unlock()
}

// Snapshot returns a copy of every counter.
func (o *Observer) Snapshot() map[string]int64 {
	out := map[string]int64{}
	if o == nil {
		return out
	}
	o.mu.Lock()
	for k, s := range o.series {
		out[k] = s.count
	}
	o.mu.Unlock()
	return out
}

// Event counts and logs one structured realtime event. reason may be empty. attrs are extra
// bounded fields (slog key/value pairs). Warn and error events are rate-gated per series.
func (o *Observer) Event(ctx context.Context, level slog.Level, event, outcome, reason string, attrs ...any) {
	if o == nil {
		return
	}
	key := "events_total{event=" + event + ",outcome=" + outcome
	if reason != "" {
		key += ",reason=" + reason
	}
	key += "}"

	o.mu.Lock()
	s := o.seriesLocked(key)
	s.count++
	o.version++
	var suppressed int64
	if level >= slog.LevelWarn {
		now := time.Now()
		if !s.lastLog.IsZero() && now.Sub(s.lastLog) < repeatLogInterval {
			s.suppressed++
			o.mu.Unlock()
			return
		}
		s.lastLog = now
		suppressed, s.suppressed = s.suppressed, 0
	}
	o.mu.Unlock()

	// Logging must never break realtime delivery, even if a handler panics.
	defer func() { _ = recover() }()
	head := []any{"event", event, "outcome", outcome}
	if reason != "" {
		head = append(head, "reason", reason)
	}
	if suppressed > 0 {
		head = append(head, "suppressed", suppressed)
	}
	o.log.Log(ctx, level, event, append(head, attrs...)...)
}

// EmitMetrics writes one "realtime.metrics" log line with every counter plus the given gauges,
// but only if a counter changed since the last emission, so an idle server stays quiet.
func (o *Observer) EmitMetrics(ctx context.Context, gauges map[string]int64) {
	if o == nil {
		return
	}
	o.mu.Lock()
	if o.version == o.lastEmitted {
		o.mu.Unlock()
		return
	}
	o.lastEmitted = o.version
	o.mu.Unlock()

	m := o.Snapshot()
	for k, v := range gauges {
		m[k] = v
	}
	defer func() { _ = recover() }()
	o.log.LogAttrs(ctx, slog.LevelInfo, "realtime.metrics",
		slog.String("event", "realtime.metrics"),
		slog.Int("series", len(m)),
		slog.Any("metrics", m),
	)
}

// closeCategory names a close code for logs and metrics. The set is fixed.
func closeCategory(code int) string {
	switch code {
	case int(StatusSessionEnded):
		return "session_ended"
	case int(StatusConnectionLimit):
		return "connection_limit"
	case 1000:
		return "normal"
	case 1001:
		return "going_away"
	case -1, 0:
		return "dropped"
	default:
		return "error_" + strconv.Itoa(code/100) + "xx"
	}
}
