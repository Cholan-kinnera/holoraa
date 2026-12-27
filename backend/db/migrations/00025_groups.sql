-- +goose Up
-- M21a: end-to-end encrypted groups of up to 12 people (ADR 0016). A group is a
-- conversation without a pair, so every pair-only path refuses it by itself.
ALTER TABLE conversations DROP CONSTRAINT conversations_type_check;
ALTER TABLE conversations ALTER COLUMN user_a_id DROP NOT NULL;
ALTER TABLE conversations ALTER COLUMN user_b_id DROP NOT NULL;
ALTER TABLE conversations ALTER COLUMN initiated_by DROP NOT NULL;
ALTER TABLE conversations ADD CONSTRAINT conversations_shape_check CHECK (
    (type = 'direct' AND user_a_id IS NOT NULL AND user_b_id IS NOT NULL AND initiated_by IS NOT NULL)
    OR (type = 'group' AND user_a_id IS NULL AND user_b_id IS NULL AND initiated_by IS NULL AND status = 'accepted'));

ALTER TABLE conversation_members
    ADD COLUMN role text NOT NULL DEFAULT 'member' CHECK (role IN ('admin', 'member')),
    ADD COLUMN state text NOT NULL DEFAULT 'active' CHECK (state IN ('active', 'invited', 'left')),
    -- Messages up to this number were sent before they joined.
    ADD COLUMN joined_sequence bigint NOT NULL DEFAULT 0 CHECK (joined_sequence >= 0);

-- Every signed member list, so phones can follow the chain.
CREATE TABLE group_rosters (
    conversation_id uuid NOT NULL REFERENCES conversations (id) ON DELETE CASCADE,
    n               integer NOT NULL CHECK (n >= 1),
    body            text NOT NULL CHECK (char_length(body) BETWEEN 1 AND 4096),
    signature       bytea NOT NULL CHECK (octet_length(signature) = 64),
    identity_key    bytea NOT NULL CHECK (octet_length(identity_key) = 32),
    created_at      timestamptz NOT NULL DEFAULT now(),
    PRIMARY KEY (conversation_id, n)
);

-- The encrypted name and picture. The server can't read either.
CREATE TABLE group_cards (
    conversation_id uuid PRIMARY KEY REFERENCES conversations (id) ON DELETE CASCADE,
    sender_id       uuid NOT NULL REFERENCES users (id) ON DELETE CASCADE,
    client_id       uuid NOT NULL,
    content         text NOT NULL CHECK (char_length(content) BETWEEN 1 AND 65536),
    updated_at      timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX idx_group_cards_sender ON group_cards (sender_id);

-- 12 people with 10 devices each is 120 sealed keys.
ALTER TABLE messages DROP CONSTRAINT messages_content_check;
ALTER TABLE messages ADD CONSTRAINT messages_content_check CHECK (char_length(content) BETWEEN 1 AND 65536);
ALTER TABLE message_reactions DROP CONSTRAINT message_reactions_content_check;
ALTER TABLE message_reactions ADD CONSTRAINT message_reactions_content_check CHECK (char_length(content) <= 32768);

-- The "exactly two members" rules are for direct chats only.
DROP TRIGGER trg_conversation_members_conv ON conversations;
CREATE CONSTRAINT TRIGGER trg_conversation_members_conv
AFTER INSERT ON conversations
DEFERRABLE INITIALLY DEFERRED
FOR EACH ROW
WHEN (NEW.type = 'direct')
EXECUTE FUNCTION trg_enforce_conv_two_members();

-- +goose StatementBegin
CREATE OR REPLACE FUNCTION trg_enforce_mem_two_members()
RETURNS TRIGGER AS $$
DECLARE
    v_id    uuid;
    v_count int;
BEGIN
    FOREACH v_id IN ARRAY CASE WHEN TG_OP = 'DELETE' THEN ARRAY[OLD.conversation_id]
                               ELSE ARRAY[NEW.conversation_id, OLD.conversation_id] END
    LOOP
        -- A deleted conversation takes its members with it.
        IF EXISTS (SELECT 1 FROM conversations WHERE id = v_id AND type = 'direct') THEN
            SELECT count(*) INTO v_count FROM conversation_members WHERE conversation_id = v_id;
            IF v_count <> 2 THEN
                RAISE EXCEPTION 'direct conversation % must have exactly two members, found %', v_id, v_count
                    USING ERRCODE = 'check_violation';
            END IF;
        END IF;
    END LOOP;
    RETURN NULL;
END;
$$ LANGUAGE plpgsql;

-- Two people with a block either way.
CREATE FUNCTION blocked_between(a uuid, b uuid) RETURNS boolean AS $$
    SELECT EXISTS (SELECT 1 FROM blocks
                   WHERE (blocker_id = a AND blocked_id = b) OR (blocker_id = b AND blocked_id = a))
$$ LANGUAGE sql STABLE;

DO $$
BEGIN
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'holoraa_app') THEN
        GRANT UPDATE (role, state, joined_sequence) ON conversation_members TO holoraa_app;
        GRANT SELECT, INSERT ON group_rosters TO holoraa_app;
        GRANT SELECT, INSERT, UPDATE, DELETE ON group_cards TO holoraa_app;
    END IF;
END
$$;
-- +goose StatementEnd

-- +goose Down
DELETE FROM conversations WHERE type = 'group';
-- Run the member checks now: waiting ones would stop the changes below.
SET CONSTRAINTS ALL IMMEDIATE;
DROP FUNCTION blocked_between(uuid, uuid);
DROP TRIGGER trg_conversation_members_conv ON conversations;
CREATE CONSTRAINT TRIGGER trg_conversation_members_conv
AFTER INSERT ON conversations
DEFERRABLE INITIALLY DEFERRED
FOR EACH ROW
EXECUTE FUNCTION trg_enforce_conv_two_members();
DROP TABLE group_cards;
DROP TABLE group_rosters;
ALTER TABLE conversation_members DROP COLUMN joined_sequence, DROP COLUMN state, DROP COLUMN role;
ALTER TABLE message_reactions DROP CONSTRAINT message_reactions_content_check;
ALTER TABLE message_reactions ADD CONSTRAINT message_reactions_content_check CHECK (char_length(content) <= 8192);
ALTER TABLE messages DROP CONSTRAINT messages_content_check;
ALTER TABLE messages ADD CONSTRAINT messages_content_check CHECK (char_length(content) BETWEEN 1 AND 32768);
ALTER TABLE conversations DROP CONSTRAINT conversations_shape_check;
ALTER TABLE conversations ALTER COLUMN initiated_by SET NOT NULL;
ALTER TABLE conversations ALTER COLUMN user_b_id SET NOT NULL;
ALTER TABLE conversations ALTER COLUMN user_a_id SET NOT NULL;
ALTER TABLE conversations ADD CONSTRAINT conversations_type_check CHECK (type IN ('direct'));
