-- +goose Up
-- Slice B (P0.3): Bind single-use WebSocket tickets to their originating session.
-- Ephemeral tickets (60s TTL) lacking a session binding are cleared before adding NOT NULL.
-- Rollback (Down section below) drops idx_ws_tickets_session_id and ws_tickets.session_id.
DELETE FROM ws_tickets;

ALTER TABLE ws_tickets
    ADD COLUMN session_id uuid NOT NULL REFERENCES sessions (id) ON DELETE CASCADE;

CREATE INDEX idx_ws_tickets_session_id ON ws_tickets (session_id);

-- +goose Down
DROP INDEX IF EXISTS idx_ws_tickets_session_id;
ALTER TABLE IF EXISTS ws_tickets DROP COLUMN IF EXISTS session_id;
