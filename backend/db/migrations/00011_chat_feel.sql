-- +goose Up
-- M12b: last seen (can be hidden) and message reactions. A reaction is an
-- end-to-end encrypted envelope; the server only knows who reacted and when.
ALTER TABLE users ADD COLUMN last_seen_at timestamptz;
ALTER TABLE user_settings ADD COLUMN show_last_seen boolean NOT NULL DEFAULT true;

CREATE TABLE message_reactions (
    message_id         uuid NOT NULL REFERENCES messages (id) ON DELETE CASCADE,
    user_id            uuid NOT NULL REFERENCES users (id) ON DELETE CASCADE,
    client_reaction_id uuid NOT NULL,
    content            text NOT NULL CHECK (char_length(content) <= 8192),
    updated_at         timestamptz NOT NULL DEFAULT now(),
    PRIMARY KEY (message_id, user_id)
);

-- +goose StatementBegin
DO $$
BEGIN
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'holoraa_app') THEN
        GRANT UPDATE (show_last_seen) ON user_settings TO holoraa_app;
        GRANT SELECT, INSERT, UPDATE, DELETE ON message_reactions TO holoraa_app;
    END IF;
END
$$;
-- +goose StatementEnd

-- +goose Down
DROP TABLE message_reactions;
ALTER TABLE user_settings DROP COLUMN show_last_seen;
ALTER TABLE users DROP COLUMN last_seen_at;
