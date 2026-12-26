-- +goose Up
-- M15f: messages both people keep on their shared page. Only which message is
-- stored; the text stays where it is, encrypted.
CREATE TABLE kept_messages (
    message_id      uuid PRIMARY KEY REFERENCES messages (id) ON DELETE CASCADE,
    conversation_id uuid NOT NULL REFERENCES conversations (id) ON DELETE CASCADE
);
CREATE INDEX idx_kept_messages_conversation ON kept_messages (conversation_id);

-- +goose StatementBegin
DO $$
BEGIN
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'holoraa_app') THEN
        GRANT SELECT, INSERT, DELETE ON kept_messages TO holoraa_app;
    END IF;
END
$$;
-- +goose StatementEnd

-- +goose Down
DROP TABLE kept_messages;
