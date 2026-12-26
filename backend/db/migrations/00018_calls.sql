-- +goose Up
-- M17a: one row per voice call, for the monthly minute cap and missed calls.
-- Signalling stays in memory; no call content is stored.
CREATE TABLE calls (
    id              uuid PRIMARY KEY,
    -- SET NULL, not CASCADE: deleting an account must not give back used minutes.
    conversation_id uuid REFERENCES conversations (id) ON DELETE SET NULL,
    caller_id       uuid REFERENCES users (id) ON DELETE SET NULL,
    created_at      timestamptz NOT NULL DEFAULT now(),
    answered_at     timestamptz,
    ended_at        timestamptz,
    declined        boolean NOT NULL DEFAULT false
);
CREATE INDEX calls_conversation_idx ON calls (conversation_id);
CREATE INDEX calls_caller_idx ON calls (caller_id);
CREATE INDEX calls_created_idx ON calls (created_at);
CREATE INDEX calls_answered_idx ON calls (answered_at) WHERE answered_at IS NOT NULL;

-- +goose StatementBegin
DO $$
BEGIN
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'holoraa_app') THEN
        GRANT SELECT, INSERT, UPDATE, DELETE ON calls TO holoraa_app;
    END IF;
END
$$;
-- +goose StatementEnd

-- +goose Down
DROP TABLE calls;
