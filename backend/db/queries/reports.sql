-- Queries for reports (M20a).

-- name: ListReportableMessages :many
-- Which of these messages the reported person really sent to the reporter.
SELECT m.id, m.created_at
FROM messages m
JOIN conversations c ON c.id = m.conversation_id
WHERE m.id = ANY(@ids::uuid[])
  AND m.sender_id = @reported_id::uuid
  AND m.deleted_at IS NULL
  AND (@reporter_id::uuid IN (c.user_a_id, c.user_b_id)
    OR (c.type = 'group' AND EXISTS (
        SELECT 1 FROM conversation_members cm
        WHERE cm.conversation_id = c.id AND cm.user_id = @reporter_id::uuid AND cm.state <> 'invited'
          AND cm.joined_sequence < m.sequence_num)));

-- name: CreateReport :exec
INSERT INTO reports (reporter_id, reported_id, reported_username, reason, note, messages)
VALUES (@reporter_id::uuid, @reported_id::uuid, @reported_username::text, @reason::text, @note::text, @messages::jsonb);

-- name: ShouldAnnounceReports :one
-- Something new to read, and no email about it in the last hour.
SELECT (EXISTS (SELECT 1 FROM reports WHERE announced_at IS NULL AND resolved_at IS NULL)
    AND NOT EXISTS (SELECT 1 FROM reports WHERE announced_at > now() - interval '1 hour'))::boolean;

-- name: MarkReportsAnnounced :exec
UPDATE reports SET announced_at = now() WHERE announced_at IS NULL;

-- name: ListReports :many
SELECT r.id, COALESCE(u.username, '')::text AS reporter_username, COALESCE(t.username, r.reported_username)::text AS reported_username,
       (r.reported_id IS NULL)::boolean AS account_deleted,
       r.reason, r.note, r.messages, r.created_at, r.resolved_at,
       (t.suspended_at IS NOT NULL)::boolean AS suspended
FROM reports r
LEFT JOIN users u ON u.id = r.reporter_id
LEFT JOIN users t ON t.id = r.reported_id
WHERE r.created_at > now() - interval '90 days'
   -- The newest report about a suspended account stays: it is where that is undone.
   OR (t.suspended_at IS NOT NULL AND r.id = (
    SELECT x.id FROM reports x WHERE x.reported_id = r.reported_id ORDER BY x.created_at DESC, x.id LIMIT 1))
-- Open ones first, so nothing can push them off the list; then the way to undo a suspension.
ORDER BY (r.resolved_at IS NOT NULL), (t.suspended_at IS NOT NULL AND r.id = (
    SELECT x.id FROM reports x WHERE x.reported_id = r.reported_id ORDER BY x.created_at DESC, x.id LIMIT 1)) DESC, r.created_at DESC, r.id
LIMIT 100;

-- name: ResolveReport :execrows
UPDATE reports SET resolved_at = COALESCE(resolved_at, now()) WHERE id = @id::uuid;

-- name: PurgeOldReports :exec
-- The newest report about a suspended account stays, as in ListReports.
DELETE FROM reports r WHERE r.created_at < now() - interval '90 days'
  AND NOT EXISTS (
      SELECT 1 FROM users u WHERE u.id = r.reported_id AND u.suspended_at IS NOT NULL
        AND r.id = (SELECT x.id FROM reports x WHERE x.reported_id = u.id ORDER BY x.created_at DESC, x.id LIMIT 1));

-- name: GetReportedID :one
SELECT reported_id FROM reports WHERE id = @id::uuid;

-- name: SetSuspended :exec
UPDATE users SET suspended_at = CASE WHEN @suspended::boolean THEN COALESCE(suspended_at, now()) END
WHERE id = @id::uuid;

-- name: RevokeUserSessions :many
UPDATE sessions SET revoked_at = now() WHERE user_id = @user_id::uuid AND revoked_at IS NULL RETURNING id::text;
