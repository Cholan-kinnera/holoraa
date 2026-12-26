-- +goose Up
-- M13: while temp_on, new messages are temporary and are deleted when either
-- person leaves the chat.
ALTER TABLE conversations ADD COLUMN temp_on boolean NOT NULL DEFAULT false;
ALTER TABLE messages ADD COLUMN temporary boolean NOT NULL DEFAULT false;
CREATE INDEX messages_temporary_idx ON messages (conversation_id) WHERE temporary;

-- +goose Down
DROP INDEX messages_temporary_idx;
ALTER TABLE messages DROP COLUMN temporary;
ALTER TABLE conversations DROP COLUMN temp_on;
