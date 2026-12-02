-- +goose Up
-- Slice D (P0.3): Monotonic per-conversation delivery sequence watermarks.
-- Rollback plan: execute the Down section below (drops delivered_at and delivered_sequence
-- from conversation_members along with their column-level UPDATE privileges).
ALTER TABLE conversation_members
    ADD COLUMN delivered_sequence bigint NOT NULL DEFAULT 0 CHECK (delivered_sequence >= 0),
    ADD COLUMN delivered_at timestamptz;

-- Initialize existing members from previously delivered incoming messages, gap-safe: the
-- watermark is the highest delivered incoming sequence that has no earlier undelivered
-- incoming message (same rule as HasUndeliveredIncomingBefore at runtime). With seq 1 and 3
-- delivered but 2 not, the watermark is 1, never 3. Members with no such message keep 0.
UPDATE conversation_members cm
SET delivered_sequence = sub.max_seq,
    delivered_at = sub.max_delivered_at
FROM (
    SELECT cm2.conversation_id,
           cm2.user_id,
           MAX(m.sequence_num) AS max_seq,
           MAX(m.delivered_at) AS max_delivered_at
    FROM conversation_members cm2
    JOIN messages m
      ON m.conversation_id = cm2.conversation_id
     AND m.sender_id <> cm2.user_id
     AND m.delivered_at IS NOT NULL
    WHERE NOT EXISTS (
        SELECT 1
        FROM messages u
        WHERE u.conversation_id = m.conversation_id
          AND u.sender_id <> cm2.user_id
          AND u.delivered_at IS NULL
          AND u.deleted_at IS NULL
          AND u.sequence_num < m.sequence_num
    )
    GROUP BY cm2.conversation_id, cm2.user_id
) sub
WHERE cm.conversation_id = sub.conversation_id
  AND cm.user_id = sub.user_id;

-- Grant least-privilege UPDATE on the new watermark columns to the runtime role if present.
-- +goose StatementBegin
DO $$
BEGIN
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'holoraa_app') THEN
        GRANT UPDATE (delivered_sequence, delivered_at) ON conversation_members TO holoraa_app;
    END IF;
END
$$;
-- +goose StatementEnd

-- +goose Down
ALTER TABLE IF EXISTS conversation_members
    DROP COLUMN IF EXISTS delivered_at,
    DROP COLUMN IF EXISTS delivered_sequence;
