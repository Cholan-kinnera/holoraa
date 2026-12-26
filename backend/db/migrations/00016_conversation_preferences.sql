-- +goose Up
-- M15d: each member can pin or mute a conversation for themselves.
ALTER TABLE conversation_members
    ADD COLUMN pinned boolean NOT NULL DEFAULT false,
    ADD COLUMN muted boolean NOT NULL DEFAULT false;

-- The runtime role may update only named member columns (00004).
-- +goose StatementBegin
DO $$
BEGIN
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'holoraa_app') THEN
        GRANT UPDATE (pinned, muted) ON conversation_members TO holoraa_app;
    END IF;
END
$$;
-- +goose StatementEnd

-- +goose Down
ALTER TABLE conversation_members DROP COLUMN pinned, DROP COLUMN muted;
