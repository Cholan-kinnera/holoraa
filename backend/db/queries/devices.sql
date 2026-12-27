-- Devices (ADR 0011). Public keys only.

-- name: UpsertDevice :one
-- Registers a device, or refreshes it. The encryption key only moves forward.
INSERT INTO devices (user_id, identity_key, enc_key, enc_key_id, enc_key_sig)
VALUES (@user_id::uuid, @identity_key, @enc_key, @enc_key_id, @enc_key_sig)
ON CONFLICT (user_id, identity_key) DO UPDATE
SET enc_key      = CASE WHEN EXCLUDED.enc_key_id > devices.enc_key_id THEN EXCLUDED.enc_key ELSE devices.enc_key END,
    enc_key_sig  = CASE WHEN EXCLUDED.enc_key_id > devices.enc_key_id THEN EXCLUDED.enc_key_sig ELSE devices.enc_key_sig END,
    enc_key_id   = GREATEST(devices.enc_key_id, EXCLUDED.enc_key_id),
    last_seen_at = now()
RETURNING id, user_id, identity_key, enc_key, enc_key_id, enc_key_sig, created_at, last_seen_at;

-- name: EvictOldDevices :exec
-- Keeps the 10 most recently seen devices of a user.
DELETE FROM devices
WHERE id IN (
    SELECT d.id FROM devices d
    WHERE d.user_id = @user_id::uuid
    ORDER BY d.last_seen_at DESC, d.created_at DESC
    OFFSET 10
);

-- name: ListConversationDevices :many
SELECT d.id, d.user_id, d.identity_key, d.enc_key, d.enc_key_id, d.enc_key_sig, d.created_at, d.last_seen_at
FROM devices d
JOIN conversation_members cm ON cm.user_id = d.user_id
WHERE cm.conversation_id = @conversation_id::uuid AND cm.state = 'active'
ORDER BY d.user_id, d.created_at;

-- name: DeleteOwnDevice :execrows
DELETE FROM devices WHERE id = @id::uuid AND user_id = @user_id::uuid;
