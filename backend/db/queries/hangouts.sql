-- Queries for hangouts (M22a, ADR 0017). The rooms themselves live in memory.

-- name: ListHangoutMembers :many
-- Who may see and join a group's hangout. Empty for anything but a group.
SELECT cm.user_id FROM conversation_members cm
JOIN conversations c ON c.id = cm.conversation_id AND c.type = 'group'
WHERE cm.conversation_id = @conversation_id::uuid AND cm.state = 'active'
  AND NOT EXISTS (SELECT 1 FROM users u WHERE u.id = cm.user_id AND u.suspended_at IS NOT NULL)
ORDER BY cm.user_id;

-- name: ListHangoutBlocks :many
-- The blocks between two active members of the group.
SELECT b.blocker_id, b.blocked_id FROM blocks b
JOIN conversation_members x ON x.conversation_id = @conversation_id::uuid AND x.user_id = b.blocker_id AND x.state = 'active'
JOIN conversation_members y ON y.conversation_id = x.conversation_id AND y.user_id = b.blocked_id AND y.state = 'active'
ORDER BY b.blocker_id, b.blocked_id;

-- name: AddHangoutUsage :exec
INSERT INTO hangout_usage (user_id, month, kbits)
VALUES (@user_id::uuid, date_trunc('month', now() AT TIME ZONE 'UTC')::date, @kbits::bigint)
ON CONFLICT (user_id, month) DO UPDATE SET kbits = hangout_usage.kbits + EXCLUDED.kbits;

-- name: HangoutUsageThisMonth :one
SELECT COALESCE(SUM(kbits), 0)::bigint AS total,
       COALESCE(SUM(kbits) FILTER (WHERE user_id = @user_id::uuid), 0)::bigint AS mine
FROM hangout_usage
WHERE month = date_trunc('month', now() AT TIME ZONE 'UTC')::date;
