-- +goose Up
-- Notifications are derived from follows and conversations; these two columns
-- are all they need: when a request was accepted, and when the user last looked.
-- Existing rows count as already seen.
ALTER TABLE conversations ADD COLUMN accepted_at timestamptz;
ALTER TABLE users ADD COLUMN notifications_seen_at timestamptz NOT NULL DEFAULT now();

-- +goose StatementBegin
DO $$
BEGIN
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'holoraa_app') THEN
        GRANT UPDATE (accepted_at) ON conversations TO holoraa_app;
        -- 00009 created avatars without a grant.
        GRANT SELECT, INSERT, UPDATE, DELETE ON avatars TO holoraa_app;
    END IF;
END
$$;
-- +goose StatementEnd

-- +goose Down
ALTER TABLE users DROP COLUMN notifications_seen_at;
ALTER TABLE conversations DROP COLUMN accepted_at;
