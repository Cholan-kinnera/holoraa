-- name: LockFileSpace :exec
-- One upload at a time counts the space, so two cannot both take the last of it.
SELECT pg_advisory_xact_lock(hashtext('holoraa.files'));

-- name: FileSpaceUsed :one
-- Without the file being asked for: a retry already has its space.
SELECT
    COALESCE(SUM(size), 0)::bigint AS total,
    COALESCE(SUM(size) FILTER (WHERE user_id = @user_id::uuid), 0)::bigint AS by_user
FROM files WHERE id <> @id::uuid;

-- name: InsertFile :execrows
-- Asking again for a file that was not sent yet is a retry of the same upload.
INSERT INTO files (id, conversation_id, user_id, size)
VALUES (@id::uuid, @conversation_id::uuid, @user_id::uuid, @size::integer)
ON CONFLICT (id) DO UPDATE SET created_at = now()
WHERE files.user_id = EXCLUDED.user_id AND files.conversation_id = EXCLUDED.conversation_id
  AND files.size = EXCLUDED.size AND NOT files.sent;

-- name: GetOwnFile :one
SELECT size, sent FROM files
WHERE id = @id::uuid AND user_id = @user_id::uuid AND conversation_id = @conversation_id::uuid;

-- name: AttachFile :execrows
UPDATE files SET message_id = @message_id::uuid, sent = true
WHERE id = @id::uuid AND user_id = @user_id::uuid AND conversation_id = @conversation_id::uuid AND NOT sent;

-- name: CanReadFile :one
SELECT EXISTS (
    SELECT 1 FROM files f
    JOIN messages m ON m.id = f.message_id
    JOIN conversations c ON c.id = m.conversation_id
    WHERE f.id = @id::uuid
      AND (@user_id::uuid IN (c.user_a_id, c.user_b_id)
        OR (c.type = 'group' AND NOT blocked_between(m.sender_id, @user_id::uuid) AND EXISTS (
            SELECT 1 FROM conversation_members cm
            WHERE cm.conversation_id = c.id AND cm.user_id = @user_id::uuid AND cm.state = 'active'
              AND cm.joined_sequence < m.sequence_num)))
);

-- name: ExpireFiles :exec
-- 30 days, unless the message is kept.
UPDATE files f SET message_id = NULL
FROM messages m
WHERE m.id = f.message_id AND m.created_at < now() - interval '30 days'
  AND NOT EXISTS (SELECT 1 FROM kept_messages k WHERE k.message_id = m.id);

-- name: ClaimDeadFiles :many
-- Files without a message. The wait outlasts the upload link, so an upload
-- cannot land after the delete; an unsent file gets time for a retry.
-- Marking them sent stops a retry from uploading or sending one meanwhile.
UPDATE files SET sent = true
WHERE id IN (
    SELECT f.id FROM files f
    WHERE f.message_id IS NULL
      AND f.created_at < now() - CASE WHEN f.sent THEN interval '10 minutes' ELSE interval '1 hour' END
    ORDER BY f.created_at LIMIT 500
    FOR UPDATE SKIP LOCKED
)
RETURNING id;

-- name: DeleteFile :exec
DELETE FROM files WHERE id = @id::uuid AND message_id IS NULL;
