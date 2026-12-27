-- +goose Up
-- M19e: photos and voice notes. The bytes are in R2, encrypted by the sender's
-- browser; the key is inside the encrypted message. A row lives as long as its
-- object: deleting a message, chat or account only empties the links here, and
-- the sweep then deletes the object and the row.
CREATE TABLE files (
    id              uuid PRIMARY KEY,
    conversation_id uuid REFERENCES conversations (id) ON DELETE SET NULL,
    user_id         uuid REFERENCES users (id) ON DELETE SET NULL,
    message_id      uuid UNIQUE REFERENCES messages (id) ON DELETE SET NULL,
    size            integer NOT NULL CHECK (size > 0),
    sent            boolean NOT NULL DEFAULT false,
    created_at      timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX files_conversation_idx ON files (conversation_id);
CREATE INDEX files_user_idx ON files (user_id);
CREATE INDEX files_orphan_idx ON files (created_at) WHERE message_id IS NULL;

-- +goose StatementBegin
DO $$
BEGIN
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'holoraa_app') THEN
        GRANT SELECT, INSERT, UPDATE, DELETE ON files TO holoraa_app;
    END IF;
END
$$;
-- +goose StatementEnd

-- +goose Down
DROP TABLE files;
