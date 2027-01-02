-- Pair Advisory Lock (Deterministic Deadlock-Free User Serialization)
-- name: AcquirePairAdvisoryLock :exec
SELECT pg_advisory_xact_lock(
    ('x' || substr(md5(LEAST(@user_a::text, @user_b::text) || ':' || GREATEST(@user_a::text, @user_b::text)), 1, 16))::bit(64)::bigint
);

-- Blocks
-- name: CheckMutualFollow :one
SELECT (
    EXISTS (SELECT 1 FROM follows WHERE follower_id = @user_a::uuid AND following_id = @user_b::uuid)
    AND
    EXISTS (SELECT 1 FROM follows WHERE follower_id = @user_b::uuid AND following_id = @user_a::uuid)
) AS is_mutual;

-- name: CheckIsBlocked :one
SELECT EXISTS (
    SELECT 1 FROM blocks
    WHERE (blocker_id = @user_a::uuid AND blocked_id = @user_b::uuid)
       OR (blocker_id = @user_b::uuid AND blocked_id = @user_a::uuid)
) AS is_blocked;

-- name: GetBlockRelationship :one
SELECT
    EXISTS (SELECT 1 FROM blocks WHERE blocker_id = @caller_id::uuid AND blocked_id = @peer_id::uuid) AS caller_blocked_peer,
    EXISTS (SELECT 1 FROM blocks WHERE blocker_id = @peer_id::uuid AND blocked_id = @caller_id::uuid) AS peer_blocked_caller;

-- name: CreateBlock :exec
INSERT INTO blocks (blocker_id, blocked_id)
VALUES ($1, $2)
ON CONFLICT (blocker_id, blocked_id) DO NOTHING;

-- name: DeleteBlock :execrows
DELETE FROM blocks
WHERE blocker_id = $1 AND blocked_id = $2;

-- name: ListBlockedUsers :many
SELECT u.id, u.username, u.display_name, u.bio, u.avatar_url
FROM blocks b JOIN users u ON u.id = b.blocked_id
WHERE b.blocker_id = $1 AND u.username IS NOT NULL
ORDER BY b.created_at DESC
LIMIT 500;

-- Conversations
-- name: GetConversationByID :one
SELECT id, type, status, user_a_id, user_b_id, initiated_by, last_message_sequence, created_at, updated_at, accepted_at, temp_on, theme, wallpaper, nickname_a, nickname_b
FROM conversations
WHERE id = $1;

-- name: GetConversationForUpdate :one
SELECT id, type, status, user_a_id, user_b_id, initiated_by, last_message_sequence, created_at, updated_at, accepted_at, temp_on, theme, wallpaper, nickname_a, nickname_b
FROM conversations
WHERE id = $1
-- Not FOR UPDATE: MarkRead holds a member row and then inserts an outbox event,
-- whose foreign key needs this row, so FOR UPDATE here could deadlock with it.
FOR NO KEY UPDATE;

-- name: GetDirectConversationByUsers :one
SELECT id, type, status, user_a_id, user_b_id, initiated_by, last_message_sequence, created_at, updated_at, accepted_at, temp_on, theme, wallpaper, nickname_a, nickname_b
FROM conversations
WHERE user_a_id = LEAST(@user_a::uuid, @user_b::uuid)
  AND user_b_id = GREATEST(@user_a::uuid, @user_b::uuid);

-- name: CreateDirectConversation :one
INSERT INTO conversations (
    id, type, status, user_a_id, user_b_id, initiated_by
)
VALUES (
    $1, 'direct', $2, LEAST(@user_a::uuid, @user_b::uuid), GREATEST(@user_a::uuid, @user_b::uuid), @initiated_by::uuid
)
RETURNING id, type, status, user_a_id, user_b_id, initiated_by, last_message_sequence, created_at, updated_at, accepted_at, temp_on, theme, wallpaper, nickname_a, nickname_b;

-- name: UpdateConversationStatus :one
UPDATE conversations
SET status = $2, updated_at = now(),
    accepted_at = CASE WHEN $2 = 'accepted' THEN now() ELSE accepted_at END
WHERE id = $1
RETURNING id, type, status, user_a_id, user_b_id, initiated_by, last_message_sequence, created_at, updated_at, accepted_at, temp_on, theme, wallpaper, nickname_a, nickname_b;

-- name: IncrementConversationSequence :one
UPDATE conversations
SET last_message_sequence = last_message_sequence + 1,
    updated_at = now()
WHERE id = $1
RETURNING last_message_sequence;

-- name: ListConversationsForUser :many
SELECT
    c.id,
    c.type,
    c.status,
    c.initiated_by::uuid AS initiated_by,
    c.last_message_sequence,
    c.created_at,
    c.updated_at,
    c.temp_on,
    c.theme,
    c.wallpaper,
    (CASE WHEN c.user_a_id = @user_id::uuid THEN c.nickname_b ELSE c.nickname_a END)::text AS nickname,
    (CASE WHEN c.user_a_id = @user_id::uuid THEN c.nickname_a ELSE c.nickname_b END)::text AS my_nickname,
    cm.last_read_sequence,
    cm.receipt_sequence,
    cm.pinned,
    cm.muted,
    (CASE WHEN c.user_a_id = @user_id::uuid THEN c.user_b_id ELSE c.user_a_id END)::uuid AS peer_id,
    u.username AS peer_username,
    u.display_name AS peer_display_name,
    u.bio AS peer_bio,
    u.avatar_url AS peer_avatar_url,
    (
        SELECT count(*)
        FROM messages m
        WHERE m.conversation_id = c.id
          AND m.sequence_num > cm.last_read_sequence
          AND m.sender_id != @user_id::uuid
          AND m.deleted_at IS NULL
    ) AS unread_count,
    COALESCE(lm.id::text, '')::text AS last_message_id,
    COALESCE(lm.sender_id::text, '')::text AS last_message_sender_id,
    COALESCE(lm.content, '')::text AS last_message_content,
    COALESCE(lm.client_message_id::text, '')::text AS last_message_client_id,
    lm.created_at AS last_message_created_at,
    COALESCE(lm.temporary, false)::boolean AS last_message_temporary,
    COALESCE(lm.sequence_num, 0)::bigint AS last_message_sequence_num,
    -- The same stored times the thread shows, so a block or a receipts change
    -- never turns an old tick backwards.
    lm.delivered_at AS last_message_delivered_at,
    lm.read_at AS last_message_read_at,
    COALESCE(lm.view_once, false)::boolean AS last_message_view_once,
    lm.opened_at AS last_message_opened_at
FROM conversations c
JOIN conversation_members cm ON cm.conversation_id = c.id AND cm.user_id = @user_id::uuid
JOIN users u ON u.id = CASE WHEN c.user_a_id = @user_id::uuid THEN c.user_b_id ELSE c.user_a_id END
LEFT JOIN LATERAL (
    SELECT id, sender_id, client_message_id, content, created_at, temporary, sequence_num, delivered_at, read_at, view_once, opened_at
    FROM messages
    WHERE conversation_id = c.id AND deleted_at IS NULL
    ORDER BY sequence_num DESC
    LIMIT 1
) lm ON true
ORDER BY c.updated_at DESC;

-- name: GetConversationForUser :one
SELECT
    c.id,
    c.type,
    c.status,
    c.initiated_by::uuid AS initiated_by,
    c.last_message_sequence,
    c.created_at,
    c.updated_at,
    c.temp_on,
    c.theme,
    c.wallpaper,
    (CASE WHEN c.user_a_id = @user_id::uuid THEN c.nickname_b ELSE c.nickname_a END)::text AS nickname,
    (CASE WHEN c.user_a_id = @user_id::uuid THEN c.nickname_a ELSE c.nickname_b END)::text AS my_nickname,
    cm.last_read_sequence,
    cm.receipt_sequence,
    cm.pinned,
    cm.muted,
    (CASE WHEN c.user_a_id = @user_id::uuid THEN c.user_b_id ELSE c.user_a_id END)::uuid AS peer_id,
    u.username AS peer_username,
    u.display_name AS peer_display_name,
    u.bio AS peer_bio,
    u.avatar_url AS peer_avatar_url,
    (
        SELECT count(*)
        FROM messages m
        WHERE m.conversation_id = c.id
          AND m.sequence_num > cm.last_read_sequence
          AND m.sender_id != @user_id::uuid
          AND m.deleted_at IS NULL
    ) AS unread_count,
    COALESCE(lm.id::text, '')::text AS last_message_id,
    COALESCE(lm.sender_id::text, '')::text AS last_message_sender_id,
    COALESCE(lm.content, '')::text AS last_message_content,
    COALESCE(lm.client_message_id::text, '')::text AS last_message_client_id,
    lm.created_at AS last_message_created_at,
    COALESCE(lm.temporary, false)::boolean AS last_message_temporary,
    COALESCE(lm.sequence_num, 0)::bigint AS last_message_sequence_num,
    -- The same stored times the thread shows, so a block or a receipts change
    -- never turns an old tick backwards.
    lm.delivered_at AS last_message_delivered_at,
    lm.read_at AS last_message_read_at,
    COALESCE(lm.view_once, false)::boolean AS last_message_view_once,
    lm.opened_at AS last_message_opened_at
FROM conversations c
JOIN conversation_members cm ON cm.conversation_id = c.id AND cm.user_id = @user_id::uuid
JOIN users u ON u.id = CASE WHEN c.user_a_id = @user_id::uuid THEN c.user_b_id ELSE c.user_a_id END
LEFT JOIN LATERAL (
    SELECT id, sender_id, client_message_id, content, created_at, temporary, sequence_num, delivered_at, read_at, view_once, opened_at
    FROM messages
    WHERE conversation_id = c.id AND deleted_at IS NULL
    ORDER BY sequence_num DESC
    LIMIT 1
) lm ON true
WHERE c.id = @conversation_id::uuid;

-- Conversation Members
-- name: CreateConversationMember :exec
INSERT INTO conversation_members (conversation_id, user_id)
VALUES ($1, $2);

-- name: GetConversationMember :one
SELECT conversation_id, user_id, last_read_message_id, last_read_sequence, last_read_at,
       receipt_message_id, receipt_sequence, receipt_at, receipt_baseline_sequence,
       delivered_sequence, delivered_at, joined_at, pinned, muted, role, state, joined_sequence
FROM conversation_members
WHERE conversation_id = $1 AND user_id = $2 AND state = 'active';

-- name: GetConversationMemberForUpdate :one
SELECT conversation_id, user_id, last_read_message_id, last_read_sequence, last_read_at,
       receipt_message_id, receipt_sequence, receipt_at, receipt_baseline_sequence,
       delivered_sequence, delivered_at, joined_at, pinned, muted, role, state, joined_sequence
FROM conversation_members
WHERE conversation_id = $1 AND user_id = $2 AND state = 'active'
FOR UPDATE;

-- name: GetConversationMembers :many
SELECT conversation_id, user_id, last_read_message_id, last_read_sequence, last_read_at,
       receipt_message_id, receipt_sequence, receipt_at, receipt_baseline_sequence,
       delivered_sequence, delivered_at, joined_at, pinned, muted, role, state, joined_sequence
FROM conversation_members
WHERE conversation_id = $1 AND state = 'active'
ORDER BY joined_at ASC;

-- name: SetConversationPreferences :execrows
UPDATE conversation_members
SET pinned = COALESCE(sqlc.narg('pinned')::boolean, pinned),
    muted = COALESCE(sqlc.narg('muted')::boolean, muted)
WHERE conversation_id = @conversation_id::uuid AND user_id = @user_id::uuid AND state = 'active';

-- name: UpdatePrivateReadWatermark :one
UPDATE conversation_members
SET last_read_message_id = @message_id::uuid,
    last_read_sequence = @sequence_num::bigint,
    last_read_at = now()
WHERE conversation_id = @conversation_id::uuid
  AND user_id = @user_id::uuid
  AND @sequence_num::bigint > last_read_sequence
RETURNING last_read_sequence;

-- name: HasUnreadIncoming :one
SELECT
    count(*) > 0 AS has_unread,
    COALESCE(bool_or(m.temporary), false)::boolean AS has_unread_temporary
FROM messages m
JOIN conversation_members cm
  ON cm.conversation_id = m.conversation_id
 AND cm.user_id = @reader_id::uuid
WHERE m.conversation_id = @conversation_id::uuid
  AND m.sender_id <> @reader_id::uuid
  AND m.deleted_at IS NULL
  AND m.sequence_num > cm.last_read_sequence;

-- name: PinConversationMembersBaseline :exec
UPDATE conversation_members
SET receipt_baseline_sequence = last_read_sequence
WHERE user_id = $1;

-- Messages
-- name: CreateMessage :one
INSERT INTO messages (
    id, conversation_id, sender_id, client_message_id, content, sequence_num, temporary, view_once
)
VALUES (
    $1, $2, $3, $4, $5, $6, $7, $8
)
RETURNING id, conversation_id, sender_id, client_message_id, content, sequence_num, created_at, delivered_at, read_at, deleted_at, temporary, view_once, opened_at;

-- name: GetMessageByClientID :one
SELECT id, conversation_id, sender_id, client_message_id, content, sequence_num, created_at, delivered_at, read_at, deleted_at, temporary, view_once, opened_at
FROM messages
WHERE conversation_id = $1 AND sender_id = $2 AND client_message_id = $3;

-- name: GetMessageByID :one
SELECT id, conversation_id, sender_id, client_message_id, content, sequence_num, created_at, delivered_at, read_at, deleted_at, temporary, view_once, opened_at
FROM messages
WHERE id = $1;

-- name: GetMessageInConversation :one
SELECT id, conversation_id, sender_id, client_message_id, content, sequence_num, created_at, delivered_at, read_at, deleted_at, temporary, view_once, opened_at
FROM messages
WHERE id = $1 AND conversation_id = $2;

-- name: ListMessagesBefore :many
SELECT id, conversation_id, sender_id, client_message_id, content, sequence_num, created_at, delivered_at, read_at, deleted_at, temporary, view_once, opened_at
FROM messages
WHERE conversation_id = @conversation_id::uuid
  AND sequence_num < @before_sequence::bigint
  AND deleted_at IS NULL
ORDER BY sequence_num DESC
LIMIT @page_limit::int;

-- name: ListMessagesAfter :many
SELECT id, conversation_id, sender_id, client_message_id, content, sequence_num, created_at, delivered_at, read_at, deleted_at, temporary, view_once, opened_at
FROM messages
WHERE conversation_id = @conversation_id::uuid
  AND sequence_num > @after_sequence::bigint
  AND deleted_at IS NULL
ORDER BY sequence_num ASC
LIMIT @page_limit::int;

-- name: ListMessagesLatest :many
SELECT id, conversation_id, sender_id, client_message_id, content, sequence_num, created_at, delivered_at, read_at, deleted_at, temporary, view_once, opened_at
FROM messages
WHERE conversation_id = @conversation_id::uuid
  AND deleted_at IS NULL
ORDER BY sequence_num DESC
LIMIT @page_limit::int;

-- name: DeleteOwnMessage :one
-- Hard delete: the text is gone from the table, not hidden behind a flag.
DELETE FROM messages
WHERE id = @message_id::uuid
  AND conversation_id = @conversation_id::uuid
  AND sender_id = @sender_id::uuid
RETURNING id, sequence_num;

-- name: DeleteOutboxEventsForMessage :exec
-- Removes queued or published events that still carry a deleted message.
DELETE FROM outbox_events
WHERE conversation_id = @conversation_id::uuid
  AND payload -> 'payload' ->> 'messageId' = @message_id::text;

-- name: DeleteCreatedEventForMessage :exec
-- Only the event that carries the content; a pending read receipt stays.
DELETE FROM outbox_events
WHERE conversation_id = @conversation_id::uuid AND event_type = 'message.created'
  AND payload -> 'payload' ->> 'messageId' = @message_id::text;

-- name: RedactOutboxSnippetsForMessage :exec
-- conversation.updated events carry a lastMessage preview; drop it, keep the status change.
UPDATE outbox_events
SET payload = payload #- '{payload,lastMessage}'
WHERE conversation_id = @conversation_id::uuid
  AND payload -> 'payload' -> 'lastMessage' ->> 'id' = @message_id::text;

-- name: PurgeFinishedOutboxEvents :execrows
-- Delivered events are not kept: they can hold message text.
DELETE FROM outbox_events
WHERE status IN ('published', 'poison')
  AND created_at < now() - make_interval(secs => @older_than_secs::double precision);

-- name: MarkMessageDelivered :execrows
UPDATE messages
SET delivered_at = COALESCE(delivered_at, now())
WHERE id = @message_id::uuid
  AND conversation_id = @conversation_id::uuid
  AND delivered_at IS NULL;

-- name: HasUndeliveredIncomingBefore :one
SELECT EXISTS (
    SELECT 1
    FROM messages
    WHERE conversation_id = @conversation_id::uuid
      AND sequence_num < @before_sequence::bigint
      AND sender_id <> @recipient_id::uuid
      AND delivered_at IS NULL
      AND deleted_at IS NULL
) AS has_gap;

-- name: MarkIncomingMessagesDeliveredUpTo :many
UPDATE messages
SET delivered_at = now()
WHERE conversation_id = @conversation_id::uuid
  AND sequence_num <= @target_sequence::bigint
  AND sender_id <> @recipient_id::uuid
  AND delivered_at IS NULL
  AND deleted_at IS NULL
RETURNING id, sender_id, sequence_num, delivered_at;

-- name: AdvanceDeliveryWatermark :one
UPDATE conversation_members
SET delivered_sequence = @delivered_sequence::bigint,
    delivered_at = now()
WHERE conversation_id = @conversation_id::uuid
  AND user_id = @recipient_id::uuid
  AND delivered_sequence < @delivered_sequence::bigint
RETURNING delivered_sequence;

-- name: MarkIncomingMessagesRead :many
UPDATE messages
SET read_at = now()
WHERE conversation_id = @conversation_id::uuid
  AND sequence_num > @baseline_sequence::bigint
  AND sequence_num <= @target_sequence::bigint
  AND sender_id != @reader_id::uuid
  AND read_at IS NULL
RETURNING id, sequence_num, read_at;

-- name: AdvanceReceiptWatermark :one
UPDATE conversation_members
SET receipt_message_id = @receipt_message_id::uuid,
    receipt_sequence = @receipt_sequence::bigint,
    receipt_at = @receipt_at::timestamptz
WHERE conversation_id = @conversation_id::uuid
  AND user_id = @reader_id::uuid
RETURNING receipt_sequence;

-- User Settings
-- name: UpsertDefaultUserSettings :exec
INSERT INTO user_settings (user_id, read_receipts_enabled)
VALUES ($1, true)
ON CONFLICT (user_id) DO NOTHING;

-- name: GetUserSettings :one
SELECT user_id, read_receipts_enabled, updated_at, show_last_seen
FROM user_settings
WHERE user_id = $1;

-- name: GetUserSettingsForUpdate :one
SELECT user_id, read_receipts_enabled, updated_at, show_last_seen
FROM user_settings
WHERE user_id = $1
FOR UPDATE;

-- name: UpdateUserSettings :one
UPDATE user_settings
SET read_receipts_enabled = $2,
    updated_at = now()
WHERE user_id = $1
RETURNING user_id, read_receipts_enabled, updated_at, show_last_seen;

-- name: SetShowLastSeen :exec
UPDATE user_settings SET show_last_seen = @show::boolean, updated_at = now() WHERE user_id = @user_id::uuid;

-- Reactions
-- name: LockMessageInConversation :one
SELECT id FROM messages WHERE id = @message_id::uuid AND conversation_id = @conversation_id::uuid FOR SHARE;

-- name: UpsertReaction :exec
INSERT INTO message_reactions (message_id, user_id, client_reaction_id, content)
VALUES (@message_id::uuid, @user_id::uuid, @client_reaction_id::uuid, @content::text)
ON CONFLICT (message_id, user_id) DO UPDATE
SET client_reaction_id = EXCLUDED.client_reaction_id, content = EXCLUDED.content, updated_at = now();

-- name: DeleteReaction :execrows
DELETE FROM message_reactions WHERE message_id = @message_id::uuid AND user_id = @user_id::uuid;

-- name: ListReactions :many
-- ponytail: newest 500 per chat; page by message when chats outgrow it.
SELECT r.message_id, r.user_id, r.client_reaction_id, r.content
FROM message_reactions r
JOIN messages m ON m.id = r.message_id
WHERE m.conversation_id = @conversation_id::uuid
ORDER BY r.updated_at DESC
LIMIT 500;

-- Outbox Events
-- name: InsertOutboxEvent :one
INSERT INTO outbox_events (
    event_type, conversation_id, payload, target_user_ids, status
)
VALUES (
    $1, $2, $3, $4, 'pending'
)
RETURNING id, event_type, conversation_id, payload, target_user_ids, attempts, status, created_at;

-- name: ClaimOutboxBatchWithLease :many
WITH claimable AS (
    SELECT id
    FROM outbox_events
    WHERE status IN ('pending', 'processing')
      AND (status = 'pending' OR lease_expires_at < now())
    ORDER BY id ASC
    LIMIT @batch_size::int
    FOR UPDATE SKIP LOCKED
)
UPDATE outbox_events e
SET status = 'processing',
    claimed_by = @worker_id::text,
    claim_token = gen_random_uuid(),
    claimed_at = now(),
    lease_expires_at = now() + interval '30 seconds',
    attempts = attempts + 1
FROM claimable c
WHERE e.id = c.id
RETURNING e.id, e.event_type, e.conversation_id, e.payload, e.target_user_ids, e.attempts, e.claim_token;

-- name: IsOutboxLeaseValid :one
SELECT EXISTS (
    SELECT 1 FROM outbox_events
    WHERE id = @id::bigint
      AND claimed_by = @worker_id::text
      AND claim_token = @claim_token::uuid
      AND lease_expires_at > now()
) AS valid;

-- name: MarkOutboxPublished :execrows
UPDATE outbox_events
SET status = 'published',
    published_at = now(),
    lease_expires_at = NULL
WHERE id = @id::bigint
  AND claimed_by = @worker_id::text
  AND claim_token = @claim_token::uuid
  AND lease_expires_at > now();

-- name: MarkOutboxPoison :execrows
UPDATE outbox_events
SET status = 'poison',
    error_message = @error_message::text,
    lease_expires_at = NULL
WHERE id = @id::bigint
  AND claimed_by = @worker_id::text
  AND claim_token = @claim_token::uuid
  AND lease_expires_at > now();

-- name: MarkOutboxSuppressed :execrows
UPDATE outbox_events
SET status = 'published',
    published_at = now(),
    error_message = @error_message::text,
    lease_expires_at = NULL
WHERE id = @id::bigint
  AND claimed_by = @worker_id::text
  AND claim_token = @claim_token::uuid
  AND lease_expires_at > now();

-- name: ScheduleOutboxRetry :execrows
UPDATE outbox_events
SET status = 'processing',
    error_message = @error_message::text,
    lease_expires_at = @next_retry_at::timestamptz
WHERE id = @id::bigint
  AND claimed_by = @worker_id::text
  AND claim_token = @claim_token::uuid
  AND lease_expires_at > now();

-- Realtime Presence & Connection Helpers
-- name: ListActiveConversationIDsForUser :many
SELECT c.id
FROM conversations c
JOIN conversation_members cm ON cm.conversation_id = c.id AND cm.user_id = @user_id::uuid AND cm.state = 'active'
WHERE c.status IN ('accepted', 'pending')
ORDER BY c.updated_at DESC;

-- name: ListPresencePeersForUser :many
-- Accepted, unblocked peers. `visible` is true only when both people share last
-- seen: whoever hides theirs cannot see other people's either.
SELECT
    u.id AS peer_id,
    u.last_seen_at,
    (COALESCE(mine.show_last_seen, true) AND COALESCE(theirs.show_last_seen, true))::boolean AS visible
FROM conversations c
JOIN conversation_members cm ON cm.conversation_id = c.id AND cm.user_id = @user_id::uuid
JOIN users u ON u.id = (CASE WHEN c.user_a_id = @user_id::uuid THEN c.user_b_id ELSE c.user_a_id END)
LEFT JOIN user_settings mine ON mine.user_id = @user_id::uuid
LEFT JOIN user_settings theirs ON theirs.user_id = u.id
WHERE c.status = 'accepted'
  AND NOT EXISTS (
      SELECT 1 FROM blocks b
      WHERE (b.blocker_id = c.user_a_id AND b.blocked_id = c.user_b_id)
         OR (b.blocker_id = c.user_b_id AND b.blocked_id = c.user_a_id)
  );

-- name: TouchLastSeen :exec
UPDATE users SET last_seen_at = now() WHERE id = @user_id::uuid;

-- WebSocket Tickets
-- name: CreateWSTicket :execrows
INSERT INTO ws_tickets (ticket_hash, user_id, session_id, expires_at)
SELECT @ticket_hash, s.user_id, s.id, @expires_at
FROM sessions s
WHERE s.id = @session_id::uuid
  AND s.user_id = @user_id::uuid
  AND s.revoked_at IS NULL
  AND now() < s.idle_expires_at
  AND now() < s.absolute_expires_at;

-- name: ConsumeWSTicket :one
WITH deleted AS (
    DELETE FROM ws_tickets
    WHERE ticket_hash = $1
      AND expires_at > now()
    RETURNING user_id, session_id
)
SELECT d.user_id, d.session_id
FROM deleted d
JOIN sessions s ON s.id = d.session_id
WHERE s.user_id = d.user_id
  AND s.revoked_at IS NULL
  AND now() < s.idle_expires_at
  AND now() < s.absolute_expires_at;

-- name: CleanupExpiredWSTickets :execrows
DELETE FROM ws_tickets
WHERE expires_at <= now();

-- name: IsSessionActiveForUser :one
SELECT EXISTS (
    SELECT 1
    FROM sessions s
    WHERE s.id = @session_id::uuid
      AND s.user_id = @user_id::uuid
      AND s.revoked_at IS NULL
      AND now() < s.idle_expires_at
      AND now() < s.absolute_expires_at
)::boolean;

-- name: ListActiveSessionIDs :many
SELECT id
FROM sessions
WHERE id = ANY(@session_ids::uuid[])
  AND revoked_at IS NULL
  AND now() < idle_expires_at
  AND now() < absolute_expires_at;

-- name: SetConversationTemp :exec
UPDATE conversations SET temp_on = @temp_on::boolean WHERE id = @conversation_id::uuid;

-- name: SetConversationLook :exec
UPDATE conversations SET theme = @theme::text, wallpaper = @wallpaper::text WHERE id = @conversation_id::uuid;

-- name: SetConversationNicknames :exec
UPDATE conversations SET nickname_a = @nickname_a::text, nickname_b = @nickname_b::text WHERE id = @conversation_id::uuid;

-- name: DeleteTemporaryMessages :many
-- Hard delete, like DeleteOwnMessage. A temporary message goes once the other
-- person has read it (their private marker, so read receipts don't matter) and
-- someone leaves (include_seen), or 24 hours after it was sent.
DELETE FROM messages m
WHERE m.conversation_id = @conversation_id::uuid AND m.temporary
  AND (m.created_at < now() - interval '24 hours'
    OR (@include_seen::boolean AND EXISTS (
      SELECT 1 FROM conversation_members cm
      WHERE cm.conversation_id = m.conversation_id AND cm.user_id <> m.sender_id
        AND cm.last_read_sequence >= m.sequence_num)))
RETURNING m.id, m.sequence_num;

-- name: ListPurgeableTemporaryConversations :many
SELECT DISTINCT c.id, c.user_a_id::uuid AS user_a_id
FROM messages m
JOIN conversations c ON c.id = m.conversation_id
WHERE m.temporary AND c.type = 'direct'
  AND (m.created_at < now() - interval '24 hours'
    OR (@include_seen::boolean AND EXISTS (
      SELECT 1 FROM conversation_members cm
      WHERE cm.conversation_id = m.conversation_id AND cm.user_id <> m.sender_id
        AND cm.last_read_sequence >= m.sequence_num)));

-- name: LockConversationMembers :exec
SELECT 1 FROM conversation_members WHERE conversation_id = @conversation_id::uuid ORDER BY user_id FOR UPDATE;

-- name: DeleteOutboxEventsForMessages :exec
DELETE FROM outbox_events
WHERE conversation_id = @conversation_id::uuid
  AND payload -> 'payload' ->> 'messageId' = ANY(@message_ids::text[]);

-- name: RedactOutboxSnippetsForMessages :exec
UPDATE outbox_events
SET payload = payload #- '{payload,lastMessage}'
WHERE conversation_id = @conversation_id::uuid
  AND payload -> 'payload' -> 'lastMessage' ->> 'id' = ANY(@message_ids::text[]);

-- name: KeepMessage :exec
INSERT INTO kept_messages (message_id, conversation_id)
VALUES (@message_id::uuid, @conversation_id::uuid)
ON CONFLICT (message_id) DO NOTHING;

-- name: UnkeepMessage :exec
DELETE FROM kept_messages
WHERE message_id = @message_id::uuid AND conversation_id = @conversation_id::uuid;

-- name: ListKeptMessages :many
SELECT m.id, m.conversation_id, m.sender_id, m.client_message_id, m.content, m.sequence_num, m.created_at, m.delivered_at, m.read_at, m.deleted_at, m.temporary, m.view_once, m.opened_at
FROM kept_messages k
JOIN messages m ON m.id = k.message_id
WHERE k.conversation_id = @conversation_id::uuid AND m.deleted_at IS NULL
ORDER BY m.sequence_num DESC
LIMIT 500;

-- name: RefreshRecentNotice :one
-- Trying several themes in a row leaves one line, not one per try.
UPDATE chat_notices SET value = @value::text, created_at = clock_timestamp()
WHERE id = (
  SELECT n.id FROM chat_notices n
  WHERE n.conversation_id = @conversation_id::uuid AND n.actor_id = @actor_id::uuid AND n.kind = @kind::text
    AND n.created_at > clock_timestamp() - interval '5 minutes'
  ORDER BY n.created_at DESC
  LIMIT 1)
RETURNING *;

-- name: InsertNotice :one
INSERT INTO chat_notices (conversation_id, actor_id, kind, value)
VALUES (@conversation_id::uuid, @actor_id::uuid, @kind::text, @value::text)
RETURNING *;

-- name: TrimNotices :exec
DELETE FROM chat_notices
WHERE id IN (
  SELECT n.id FROM chat_notices n
  WHERE n.conversation_id = @conversation_id::uuid
  ORDER BY n.created_at DESC, n.id
  OFFSET 100);

-- name: ListNotices :many
SELECT * FROM chat_notices
WHERE conversation_id = @conversation_id::uuid
ORDER BY created_at DESC, id
LIMIT 100;

-- name: DeleteOldCallNotices :exec
-- The privacy page promises call history goes after 60 days.
DELETE FROM chat_notices WHERE kind = 'call' AND created_at < now() - interval '60 days';
