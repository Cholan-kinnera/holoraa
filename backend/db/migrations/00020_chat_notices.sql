-- +goose Up
-- M19a: lines in a chat such as "Ana changed the theme to Forest". They say who
-- did what, never message text, so they are not end-to-end encrypted.
CREATE TABLE chat_notices (
    id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    conversation_id uuid NOT NULL REFERENCES conversations (id) ON DELETE CASCADE,
    actor_id        uuid NOT NULL REFERENCES users (id) ON DELETE CASCADE,
    kind            text NOT NULL CHECK (kind IN ('theme', 'wallpaper')),
    value           text NOT NULL CHECK (char_length(value) BETWEEN 1 AND 64),
    created_at      timestamptz NOT NULL DEFAULT clock_timestamp()
);
CREATE INDEX idx_chat_notices_conversation ON chat_notices (conversation_id, created_at DESC);
CREATE INDEX idx_chat_notices_actor ON chat_notices (actor_id);

-- +goose StatementBegin
DO $$
BEGIN
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'holoraa_app') THEN
        GRANT SELECT, INSERT, DELETE ON chat_notices TO holoraa_app;
        GRANT UPDATE (value, created_at) ON chat_notices TO holoraa_app;
    END IF;
END
$$;
-- +goose StatementEnd

-- +goose Down
DROP TABLE chat_notices;
