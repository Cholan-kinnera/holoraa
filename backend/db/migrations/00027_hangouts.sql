-- +goose Up
-- M22a: how much relay traffic hangouts used, per person per month, for the cap
-- (ADR 0017). Who was in a hangout, and with whom, is kept only in memory.
CREATE TABLE hangout_usage (
    -- SET NULL, not CASCADE: deleting an account must not give back used traffic.
    user_id uuid REFERENCES users (id) ON DELETE SET NULL,
    month   date NOT NULL,
    kbits   bigint NOT NULL,
    UNIQUE (user_id, month)
);
CREATE INDEX hangout_usage_month_idx ON hangout_usage (month);

-- +goose StatementBegin
DO $$
BEGIN
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'holoraa_app') THEN
        GRANT SELECT, INSERT, UPDATE, DELETE ON hangout_usage TO holoraa_app;
    END IF;
END
$$;
-- +goose StatementEnd

-- +goose Down
DROP TABLE hangout_usage;
