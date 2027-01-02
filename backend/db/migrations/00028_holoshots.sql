-- +goose Up
-- M26: a Holoshot is a photo its recipient can open once (ADR 0018). Opening
-- replaces the message content with a marker and lets go of the file.
ALTER TABLE messages ADD COLUMN view_once boolean NOT NULL DEFAULT false;
ALTER TABLE messages ADD COLUMN opened_at timestamptz;

-- +goose Down
-- Without the flag they would turn into ordinary photos, so their files go first.
UPDATE files f SET message_id = NULL FROM messages m WHERE m.id = f.message_id AND m.view_once;
ALTER TABLE messages DROP COLUMN opened_at;
ALTER TABLE messages DROP COLUMN view_once;
