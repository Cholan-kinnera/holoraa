-- name: UpsertNote :exec
INSERT INTO notes (user_id, body) VALUES (@user_id::uuid, @body::text)
ON CONFLICT (user_id) DO UPDATE SET body = EXCLUDED.body, created_at = now();

-- name: DeleteNote :exec
DELETE FROM notes WHERE user_id = @user_id::uuid;

-- name: PurgeExpiredNotes :exec
DELETE FROM notes WHERE created_at <= now() - interval '24 hours';

-- name: ListNotes :many
-- The caller's own note and those of accepted, unblocked chats, under 24 hours old.
SELECT n.user_id, n.body, n.created_at
FROM notes n
WHERE n.created_at > now() - interval '24 hours'
  AND (
      n.user_id = @user_id::uuid
      OR EXISTS (
          SELECT 1 FROM conversations c
          WHERE c.status = 'accepted'
            AND c.user_a_id = LEAST(n.user_id, @user_id::uuid)
            AND c.user_b_id = GREATEST(n.user_id, @user_id::uuid)
            AND NOT EXISTS (
                SELECT 1 FROM blocks b
                WHERE (b.blocker_id = c.user_a_id AND b.blocked_id = c.user_b_id)
                   OR (b.blocker_id = c.user_b_id AND b.blocked_id = c.user_a_id)
            )
      )
  )
ORDER BY (n.user_id = @user_id::uuid) DESC, n.created_at DESC
LIMIT 200;
