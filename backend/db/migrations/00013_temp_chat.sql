-- +goose Up
-- M13: while temp_on, new messages are temporary and are deleted when either
-- person leaves the chat.
ALTER TABLE conversations ADD COLUMN temp_on boolean NOT NULL DEFAULT false;
ALTER TABLE messages ADD COLUMN temporary boolean NOT NULL DEFAULT false;
CREATE INDEX messages_temporary_idx ON messages (conversation_id) WHERE temporary;

-- The runtime role may update only named conversation columns (00004).
-- +goose StatementBegin
DO $$
BEGIN
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'holoraa_app') THEN
        GRANT UPDATE (temp_on) ON conversations TO holoraa_app;
    END IF;
END
$$;
-- +goose StatementEnd

-- +goose Down
DROP INDEX messages_temporary_idx;
ALTER TABLE messages DROP COLUMN temporary;
ALTER TABLE conversations DROP COLUMN temp_on;
