-- +goose Up
-- M20a: reports about a person. messages holds the text the reporter chose to
-- show, as they gave it: the server cannot check it against the encrypted
-- original. Rows are deleted after 90 days.
CREATE TABLE reports (
    id                uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    reporter_id       uuid REFERENCES users (id) ON DELETE SET NULL,
    reported_id       uuid REFERENCES users (id) ON DELETE SET NULL,
    -- Kept if the account is deleted or renamed before the report is read.
    reported_username text NOT NULL,
    reason            text NOT NULL CHECK (reason IN ('harassment', 'spam', 'sexual', 'violence', 'underage', 'impersonation', 'other')),
    note              text NOT NULL DEFAULT '' CHECK (char_length(note) <= 500),
    messages          jsonb NOT NULL DEFAULT '[]',
    created_at        timestamptz NOT NULL DEFAULT now(),
    -- When the owner was emailed that there is something to read.
    announced_at      timestamptz,
    resolved_at       timestamptz
);
CREATE INDEX reports_created_idx ON reports (created_at);
CREATE INDEX reports_reporter_idx ON reports (reporter_id);
CREATE INDEX reports_reported_idx ON reports (reported_id);

-- +goose StatementBegin
DO $$
BEGIN
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'holoraa_app') THEN
        GRANT SELECT, INSERT, UPDATE, DELETE ON reports TO holoraa_app;
    END IF;
END
$$;
-- +goose StatementEnd

-- +goose Down
DROP TABLE reports;
