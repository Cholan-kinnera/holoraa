-- name: InsertCall :execrows
INSERT INTO calls (id, conversation_id, caller_id)
VALUES (@id::uuid, @conversation_id::uuid, @caller_id::uuid)
ON CONFLICT (id) DO NOTHING;

-- name: MarkCallAnswered :exec
UPDATE calls SET answered_at = now() WHERE id = @id::uuid;

-- name: EndCall :exec
UPDATE calls SET ended_at = now(), declined = @declined::boolean
WHERE id = @id::uuid AND ended_at IS NULL;

-- name: CallSecondsThisMonth :one
-- Time used by calls answered this UTC month, by everyone and by one caller. No
-- call counts for more than 60 minutes, so a row left open by a crash is bounded.
SELECT
    COALESCE(SUM(seconds), 0)::bigint AS total,
    COALESCE(SUM(seconds) FILTER (WHERE caller_id = @caller_id::uuid), 0)::bigint AS by_caller
FROM (
    SELECT caller_id,
           EXTRACT(EPOCH FROM LEAST(COALESCE(ended_at, now()), answered_at + interval '60 minutes') - answered_at) AS seconds
    FROM calls
    WHERE answered_at >= date_trunc('month', now() AT TIME ZONE 'UTC') AT TIME ZONE 'UTC'
) used;

-- name: DeleteOldCalls :exec
DELETE FROM calls WHERE created_at < now() - interval '60 days';
