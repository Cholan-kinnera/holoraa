package messaging_test

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"

	"github.com/Cholan-kinnera/holoraa/backend/internal/messaging"
	"github.com/Cholan-kinnera/holoraa/backend/internal/testdb"
)

func createTestUser(t testing.TB, pool *pgxpool.Pool, username string) string {
	t.Helper()
	var id string
	err := pool.QueryRow(context.Background(),
		"INSERT INTO users (username, display_name) VALUES ($1, $2) RETURNING id",
		username, username,
	).Scan(&id)
	if err != nil {
		t.Fatalf("insert test user %s: %v", username, err)
	}
	return id
}

func followUser(t testing.TB, pool *pgxpool.Pool, followerID, followingID string) {
	t.Helper()
	_, err := pool.Exec(context.Background(),
		"INSERT INTO follows (follower_id, following_id) VALUES ($1, $2) ON CONFLICT DO NOTHING",
		followerID, followingID,
	)
	if err != nil {
		t.Fatalf("follow user: %v", err)
	}
}

func TestDirectConversationLifecycle(t *testing.T) {
	pool := testdb.Pool(t)
	svc := messaging.NewService(pool)
	ctx := context.Background()

	alice := createTestUser(t, pool, "alice_cycle")
	bob := createTestUser(t, pool, "bob_cycle")
	carol := createTestUser(t, pool, "carol_cycle")

	// 1. Non-mutual follow -> pending conversation
	conv1, created, err := svc.GetOrCreateDirectConversation(ctx, alice, "bob_cycle")
	if err != nil {
		t.Fatalf("create conv alice-bob: %v", err)
	}
	if !created {
		t.Fatalf("expected created=true for new conversation")
	}
	if conv1.Status != "pending" {
		t.Fatalf("expected status=pending, got %s", conv1.Status)
	}

	// 2. Idempotent retrieval
	conv1Again, createdAgain, err := svc.GetOrCreateDirectConversation(ctx, alice, "bob_cycle")
	if err != nil {
		t.Fatalf("get conv alice-bob: %v", err)
	}
	if createdAgain {
		t.Fatalf("expected created=false for existing conversation")
	}
	if conv1Again.ID != conv1.ID {
		t.Fatalf("expected matching conv ID, got %s vs %s", conv1Again.ID, conv1.ID)
	}

	// 3. Peer can also retrieve same conversation
	convFromBob, createdFromBob, err := svc.GetOrCreateDirectConversation(ctx, bob, "alice_cycle")
	if err != nil {
		t.Fatalf("bob get conv: %v", err)
	}
	if createdFromBob {
		t.Fatalf("bob should not create duplicate conversation")
	}
	if convFromBob.ID != conv1.ID {
		t.Fatalf("bob got different conv ID: %s vs %s", convFromBob.ID, conv1.ID)
	}

	// 4. Mutual follow -> auto-accepted
	followUser(t, pool, alice, carol)
	followUser(t, pool, carol, alice)
	conv2, created2, err := svc.GetOrCreateDirectConversation(ctx, alice, "carol_cycle")
	if err != nil {
		t.Fatalf("create conv alice-carol: %v", err)
	}
	if !created2 {
		t.Fatalf("expected created=true")
	}
	if conv2.Status != "accepted" {
		t.Fatalf("expected status=accepted for mutual follow, got %s", conv2.Status)
	}

	// 5. Self-conversation rejected
	_, _, err = svc.GetOrCreateDirectConversation(ctx, alice, "alice_cycle")
	if !errors.Is(err, messaging.ErrSelfConversation) {
		t.Fatalf("expected ErrSelfConversation, got %v", err)
	}

	// 6. Unknown user rejected
	_, _, err = svc.GetOrCreateDirectConversation(ctx, alice, "nonexistent_user")
	if !errors.Is(err, messaging.ErrUserNotFound) {
		t.Fatalf("expected ErrUserNotFound, got %v", err)
	}
}

func TestConversationAcceptDecline(t *testing.T) {
	pool := testdb.Pool(t)
	svc := messaging.NewService(pool)
	ctx := context.Background()

	alice := createTestUser(t, pool, "alice_acc")
	bob := createTestUser(t, pool, "bob_acc")

	conv, _, err := svc.GetOrCreateDirectConversation(ctx, alice, "bob_acc")
	if err != nil {
		t.Fatalf("create conv: %v", err)
	}

	// Initiator sends 1 message in pending request
	clientMsg1 := messaging.NewUUID()
	msg1, err := svc.SendMessage(ctx, alice, conv.ID, clientMsg1, "Hello Bob!")
	if err != nil {
		t.Fatalf("send message 1: %v", err)
	}
	if msg1.SequenceNum != 1 {
		t.Fatalf("expected sequence 1, got %d", msg1.SequenceNum)
	}

	// Initiator sending 2nd message fails
	clientMsg2 := messaging.NewUUID()
	_, err = svc.SendMessage(ctx, alice, conv.ID, clientMsg2, "Hello again Bob!")
	if !errors.Is(err, messaging.ErrPendingLimit) {
		t.Fatalf("expected ErrPendingLimit, got %v", err)
	}

	// Recipient replying in pending state fails
	clientMsgBob := messaging.NewUUID()
	_, err = svc.SendMessage(ctx, bob, conv.ID, clientMsgBob, "Hi Alice!")
	if !errors.Is(err, messaging.ErrPendingRecipient) {
		t.Fatalf("expected ErrPendingRecipient, got %v", err)
	}

	// Initiator cannot accept their own request
	_, err = svc.AcceptConversation(ctx, alice, conv.ID)
	if !errors.Is(err, messaging.ErrForbidden) {
		t.Fatalf("expected ErrForbidden for initiator accepting, got %v", err)
	}

	// Recipient accepts request
	acceptedConv, err := svc.AcceptConversation(ctx, bob, conv.ID)
	if err != nil {
		t.Fatalf("bob accept: %v", err)
	}
	if acceptedConv.Status != "accepted" {
		t.Fatalf("expected accepted status, got %s", acceptedConv.Status)
	}

	// Now recipient can reply
	replyMsg, err := svc.SendMessage(ctx, bob, conv.ID, clientMsgBob, "Hi Alice, accepted!")
	if err != nil {
		t.Fatalf("bob reply after accept: %v", err)
	}
	if replyMsg.SequenceNum != 2 {
		t.Fatalf("expected sequence 2, got %d", replyMsg.SequenceNum)
	}

	// And alice can send more messages
	msg3, err := svc.SendMessage(ctx, alice, conv.ID, clientMsg2, "Awesome!")
	if err != nil {
		t.Fatalf("alice send after accept: %v", err)
	}
	if msg3.SequenceNum != 3 {
		t.Fatalf("expected sequence 3, got %d", msg3.SequenceNum)
	}

	// Test Decline flow in a separate conversation
	carol := createTestUser(t, pool, "carol_dec")
	convCarol, _, err := svc.GetOrCreateDirectConversation(ctx, alice, "carol_dec")
	if err != nil {
		t.Fatalf("create conv with carol: %v", err)
	}

	// Initiator cannot decline
	_, err = svc.DeclineConversation(ctx, alice, convCarol.ID)
	if !errors.Is(err, messaging.ErrForbidden) {
		t.Fatalf("expected ErrForbidden for initiator declining, got %v", err)
	}

	// Carol declines
	declinedConv, err := svc.DeclineConversation(ctx, carol, convCarol.ID)
	if err != nil {
		t.Fatalf("carol decline: %v", err)
	}
	if declinedConv.Status != "declined" {
		t.Fatalf("expected declined, got %s", declinedConv.Status)
	}

	// Sends in declined conversation are rejected
	_, err = svc.SendMessage(ctx, alice, convCarol.ID, messaging.NewUUID(), "Are you there?")
	if !errors.Is(err, messaging.ErrDeclined) {
		t.Fatalf("expected ErrDeclined, got %v", err)
	}
}

func TestBlockingLifecycle(t *testing.T) {
	pool := testdb.Pool(t)
	svc := messaging.NewService(pool)
	ctx := context.Background()

	alice := createTestUser(t, pool, "alice_block")
	bob := createTestUser(t, pool, "bob_block")

	// Block user
	if err := svc.BlockUser(ctx, alice, "bob_block"); err != nil {
		t.Fatalf("alice block bob: %v", err)
	}

	// Creating conversation while blocked fails
	_, _, err := svc.GetOrCreateDirectConversation(ctx, alice, "bob_block")
	if !errors.Is(err, messaging.ErrBlocked) {
		t.Fatalf("expected ErrBlocked, got %v", err)
	}
	_, _, err = svc.GetOrCreateDirectConversation(ctx, bob, "alice_block")
	if !errors.Is(err, messaging.ErrBlocked) {
		t.Fatalf("expected ErrBlocked, got %v", err)
	}

	// Unblock
	if err := svc.UnblockUser(ctx, alice, "bob_block"); err != nil {
		t.Fatalf("alice unblock bob: %v", err)
	}

	// Create conversation succeeds
	conv, _, err := svc.GetOrCreateDirectConversation(ctx, alice, "bob_block")
	if err != nil {
		t.Fatalf("create conv after unblock: %v", err)
	}

	// Block again
	if err := svc.BlockUser(ctx, bob, "alice_block"); err != nil {
		t.Fatalf("bob block alice: %v", err)
	}

	// Sending message while blocked fails
	_, err = svc.SendMessage(ctx, alice, conv.ID, messaging.NewUUID(), "Hello")
	if !errors.Is(err, messaging.ErrBlocked) {
		t.Fatalf("expected ErrBlocked on send, got %v", err)
	}

	// Self-block rejected
	err = svc.BlockUser(ctx, alice, "alice_block")
	if !errors.Is(err, messaging.ErrSelfBlock) {
		t.Fatalf("expected ErrSelfBlock, got %v", err)
	}
}

func TestBlockDeclinesTheirPendingRequestAndStopsAccept(t *testing.T) {
	pool := testdb.Pool(t)
	svc := messaging.NewService(pool)
	ctx := context.Background()

	ana := createTestUser(t, pool, "ana_blockreq")
	ben := createTestUser(t, pool, "ben_blockreq")
	cara := createTestUser(t, pool, "cara_blockreq")

	// Ben sends Ana a request; Ana blocks Ben: the request is declined, so it
	// leaves her list and cannot be accepted.
	conv, _, err := svc.GetOrCreateDirectConversation(ctx, ben, "ana_blockreq")
	if err != nil {
		t.Fatalf("ben opens chat: %v", err)
	}
	if conv.Status != "pending" {
		t.Fatalf("expected a pending request, got %q", conv.Status)
	}
	if err := svc.BlockUser(ctx, ana, "ben_blockreq"); err != nil {
		t.Fatalf("ana blocks ben: %v", err)
	}
	got, err := svc.GetConversation(ctx, ana, conv.ID)
	if err != nil {
		t.Fatalf("get conv: %v", err)
	}
	if got.Status != "declined" {
		t.Fatalf("expected the blocked request to be declined, got %q", got.Status)
	}
	if _, err := svc.AcceptConversation(ctx, ana, conv.ID); err == nil {
		t.Fatal("accepting a blocked person's request must fail")
	}

	// Ana sends Cara a request, then Cara is blocked by Ana: Ana's own outgoing
	// request is left alone, but Cara can no longer accept it.
	out, _, err := svc.GetOrCreateDirectConversation(ctx, ana, "cara_blockreq")
	if err != nil {
		t.Fatalf("ana opens chat: %v", err)
	}
	if err := svc.BlockUser(ctx, ana, "cara_blockreq"); err != nil {
		t.Fatalf("ana blocks cara: %v", err)
	}
	got, err = svc.GetConversation(ctx, cara, out.ID)
	if err != nil {
		t.Fatalf("get conv: %v", err)
	}
	if got.Status != "pending" {
		t.Fatalf("the blocker's own request should stay pending, got %q", got.Status)
	}
	if _, err := svc.AcceptConversation(ctx, cara, out.ID); !errors.Is(err, messaging.ErrBlocked) {
		t.Fatalf("expected ErrBlocked on accept, got %v", err)
	}
}

func TestMessageOrderingAndIdempotency(t *testing.T) {
	pool := testdb.Pool(t)
	svc := messaging.NewService(pool)
	ctx := context.Background()

	alice := createTestUser(t, pool, "alice_msg")
	bob := createTestUser(t, pool, "bob_msg")
	followUser(t, pool, alice, bob)
	followUser(t, pool, bob, alice)

	conv, _, err := svc.GetOrCreateDirectConversation(ctx, alice, "bob_msg")
	if err != nil {
		t.Fatalf("create conv: %v", err)
	}

	clientMsgID := messaging.NewUUID()
	msg1, err := svc.SendMessage(ctx, alice, conv.ID, clientMsgID, "Idempotent test message")
	if err != nil {
		t.Fatalf("send message: %v", err)
	}
	if msg1.SequenceNum != 1 {
		t.Fatalf("expected seq 1, got %d", msg1.SequenceNum)
	}

	// Send duplicate with same client_message_id
	msg1Retry, err := svc.SendMessage(ctx, alice, conv.ID, clientMsgID, "Idempotent test message")
	if err != nil {
		t.Fatalf("send duplicate message: %v", err)
	}
	if msg1Retry.ID != msg1.ID || msg1Retry.SequenceNum != msg1.SequenceNum {
		t.Fatalf("idempotent retry mismatch: got ID=%s Seq=%d", msg1Retry.ID, msg1Retry.SequenceNum)
	}

	// Verify only 1 message exists in database
	var count int
	err = pool.QueryRow(ctx, "SELECT count(*) FROM messages WHERE conversation_id = $1", conv.ID).Scan(&count)
	if err != nil || count != 1 {
		t.Fatalf("expected count 1, got %d (err: %v)", count, err)
	}

	// Verify outbox event was recorded
	var outboxCount int
	err = pool.QueryRow(ctx, "SELECT count(*) FROM outbox_events WHERE conversation_id = $1 AND event_type = 'message.created'", conv.ID).Scan(&outboxCount)
	if err != nil || outboxCount != 1 {
		t.Fatalf("expected outbox event count 1, got %d (err: %v)", outboxCount, err)
	}
}

func TestKeysetPagination(t *testing.T) {
	pool := testdb.Pool(t)
	svc := messaging.NewService(pool)
	ctx := context.Background()

	alice := createTestUser(t, pool, "alice_page")
	bob := createTestUser(t, pool, "bob_page")
	followUser(t, pool, alice, bob)
	followUser(t, pool, bob, alice)

	conv, _, err := svc.GetOrCreateDirectConversation(ctx, alice, "bob_page")
	if err != nil {
		t.Fatalf("create conv: %v", err)
	}

	msgIDs := make([]string, 10)
	for i := 0; i < 10; i++ {
		msg, err := svc.SendMessage(ctx, alice, conv.ID, messaging.NewUUID(), fmt.Sprintf("Message %d", i+1))
		if err != nil {
			t.Fatalf("send message %d: %v", i+1, err)
		}
		msgIDs[i] = msg.ID
	}

	// 1. Latest messages (limit 4)
	pageLatest, err := svc.ListMessages(ctx, alice, conv.ID, "", "", 4)
	if err != nil {
		t.Fatalf("list latest: %v", err)
	}
	if len(pageLatest.Messages) != 4 || !pageLatest.HasMore {
		t.Fatalf("expected 4 messages and hasMore=true, got %d, %v", len(pageLatest.Messages), pageLatest.HasMore)
	}
	if pageLatest.Messages[0].SequenceNum != 10 {
		t.Fatalf("expected latest message seq 10, got %d", pageLatest.Messages[0].SequenceNum)
	}

	// 2. Before cursor (messages older than message 8)
	pageBefore, err := svc.ListMessages(ctx, alice, conv.ID, msgIDs[7], "", 3) // msgIDs[7] is seq 8
	if err != nil {
		t.Fatalf("list before: %v", err)
	}
	if len(pageBefore.Messages) != 3 || !pageBefore.HasMore {
		t.Fatalf("expected 3 messages, got %d", len(pageBefore.Messages))
	}
	if pageBefore.Messages[0].SequenceNum != 7 {
		t.Fatalf("expected first message seq 7, got %d", pageBefore.Messages[0].SequenceNum)
	}

	// 3. After cursor (messages newer than message 3, oldest first)
	pageAfter, err := svc.ListMessages(ctx, alice, conv.ID, "", msgIDs[2], 3) // msgIDs[2] is seq 3
	if err != nil {
		t.Fatalf("list after: %v", err)
	}
	if len(pageAfter.Messages) != 3 || !pageAfter.HasMore {
		t.Fatalf("expected 3 messages, got %d", len(pageAfter.Messages))
	}
	if pageAfter.Messages[0].SequenceNum != 4 {
		t.Fatalf("expected seq 4, got %d", pageAfter.Messages[0].SequenceNum)
	}

	// 4. Soft-deleted message handling
	// Soft delete message 5 (msgIDs[4])
	_, err = pool.Exec(ctx, "UPDATE messages SET deleted_at = now() WHERE id = $1", msgIDs[4])
	if err != nil {
		t.Fatalf("soft delete message: %v", err)
	}

	// Message 5 still acts as valid cursor
	pageSoftCursor, err := svc.ListMessages(ctx, alice, conv.ID, msgIDs[4], "", 5)
	if err != nil {
		t.Fatalf("list before soft-deleted message: %v", err)
	}
	if pageSoftCursor.Messages[0].SequenceNum != 4 {
		t.Fatalf("expected seq 4 right before deleted seq 5, got %d", pageSoftCursor.Messages[0].SequenceNum)
	}

	// 5. Invalid cursor rejected
	_, err = svc.ListMessages(ctx, alice, conv.ID, messaging.NewUUID(), "", 10)
	if !errors.Is(err, messaging.ErrInvalidCursor) {
		t.Fatalf("expected ErrInvalidCursor, got %v", err)
	}

	// 6. Conflicting cursors rejected
	_, err = svc.ListMessages(ctx, alice, conv.ID, msgIDs[5], msgIDs[2], 10)
	if !errors.Is(err, messaging.ErrInvalidCursorCombo) {
		t.Fatalf("expected ErrInvalidCursorCombo, got %v", err)
	}
}

func TestDualReadWatermarksAndPrivacyReceipts(t *testing.T) {
	pool := testdb.Pool(t)
	svc := messaging.NewService(pool)
	ctx := context.Background()

	alice := createTestUser(t, pool, "alice_receipt")
	bob := createTestUser(t, pool, "bob_receipt")
	followUser(t, pool, alice, bob)
	followUser(t, pool, bob, alice)

	conv, _, err := svc.GetOrCreateDirectConversation(ctx, alice, "bob_receipt")
	if err != nil {
		t.Fatalf("create conv: %v", err)
	}

	// Alice sends 3 messages
	m1, _ := svc.SendMessage(ctx, alice, conv.ID, messaging.NewUUID(), "Msg 1")
	m2, _ := svc.SendMessage(ctx, alice, conv.ID, messaging.NewUUID(), "Msg 2")
	m3, _ := svc.SendMessage(ctx, alice, conv.ID, messaging.NewUUID(), "Msg 3")

	// 1. Alice viewing her own messages does not advance receipt_sequence and emits 0 outbox events
	if err := svc.MarkRead(ctx, alice, conv.ID, m3.ID); err != nil {
		t.Fatalf("alice mark read own messages: %v", err)
	}
	var aliceMem struct {
		LastReadSeq int64
		ReceiptSeq  int64
	}
	err = pool.QueryRow(ctx, "SELECT last_read_sequence, receipt_sequence FROM conversation_members WHERE conversation_id = $1 AND user_id = $2", conv.ID, alice).
		Scan(&aliceMem.LastReadSeq, &aliceMem.ReceiptSeq)
	if err != nil {
		t.Fatalf("read alice member: %v", err)
	}
	if aliceMem.LastReadSeq != 3 || aliceMem.ReceiptSeq != 0 {
		t.Fatalf("expected alice last_read=3, receipt=0, got %d, %d", aliceMem.LastReadSeq, aliceMem.ReceiptSeq)
	}
	var readEventCount int
	_ = pool.QueryRow(ctx, "SELECT count(*) FROM outbox_events WHERE event_type = 'message.read'").Scan(&readEventCount)
	if readEventCount != 0 {
		t.Fatalf("expected 0 read outbox events when viewing own messages, got %d", readEventCount)
	}

	// 2. Bob reads up to message 2 with receipts enabled (default is true)
	if err := svc.MarkRead(ctx, bob, conv.ID, m2.ID); err != nil {
		t.Fatalf("bob mark read: %v", err)
	}
	var bobMem struct {
		LastReadSeq int64
		ReceiptSeq  int64
	}
	err = pool.QueryRow(ctx, "SELECT last_read_sequence, receipt_sequence FROM conversation_members WHERE conversation_id = $1 AND user_id = $2", conv.ID, bob).
		Scan(&bobMem.LastReadSeq, &bobMem.ReceiptSeq)
	if err != nil {
		t.Fatalf("read bob member: %v", err)
	}
	if bobMem.LastReadSeq != 2 || bobMem.ReceiptSeq != 2 {
		t.Fatalf("expected bob last_read=2, receipt=2, got %d, %d", bobMem.LastReadSeq, bobMem.ReceiptSeq)
	}

	// Verify message 1 and 2 have read_at populated, message 3 is null
	var m1Read, m2Read, m3Read bool
	_ = pool.QueryRow(ctx, "SELECT read_at IS NOT NULL FROM messages WHERE id = $1", m1.ID).Scan(&m1Read)
	_ = pool.QueryRow(ctx, "SELECT read_at IS NOT NULL FROM messages WHERE id = $1", m2.ID).Scan(&m2Read)
	_ = pool.QueryRow(ctx, "SELECT read_at IS NOT NULL FROM messages WHERE id = $1", m3.ID).Scan(&m3Read)
	if !m1Read || !m2Read || m3Read {
		t.Fatalf("unexpected read_at states: m1=%v m2=%v m3=%v", m1Read, m2Read, m3Read)
	}

	// 3. Bob disables read receipts
	_, err = svc.UpdateSettings(ctx, bob, false)
	if err != nil {
		t.Fatalf("bob disable receipts: %v", err)
	}

	// Alice sends message 4 and 5
	m4, _ := svc.SendMessage(ctx, alice, conv.ID, messaging.NewUUID(), "Msg 4")
	m5, _ := svc.SendMessage(ctx, alice, conv.ID, messaging.NewUUID(), "Msg 5")

	// Bob reads up to message 5 while disabled
	if err := svc.MarkRead(ctx, bob, conv.ID, m5.ID); err != nil {
		t.Fatalf("bob read m5 disabled: %v", err)
	}
	_ = pool.QueryRow(ctx, "SELECT last_read_sequence, receipt_sequence FROM conversation_members WHERE conversation_id = $1 AND user_id = $2", conv.ID, bob).
		Scan(&bobMem.LastReadSeq, &bobMem.ReceiptSeq)
	if bobMem.LastReadSeq != 5 || bobMem.ReceiptSeq != 2 {
		t.Fatalf("expected private watermark 5, frozen receipt watermark 2, got %d, %d", bobMem.LastReadSeq, bobMem.ReceiptSeq)
	}

	// Messages 4 and 5 must have read_at = NULL
	var m4Read, m5Read bool
	_ = pool.QueryRow(ctx, "SELECT read_at IS NOT NULL FROM messages WHERE id = $1", m4.ID).Scan(&m4Read)
	_ = pool.QueryRow(ctx, "SELECT read_at IS NOT NULL FROM messages WHERE id = $1", m5.ID).Scan(&m5Read)
	if m4Read || m5Read {
		t.Fatalf("messages read during disabled period must NOT have read_at set")
	}

	// 4. Bob re-enables read receipts (pins baseline to last_read_sequence = 5)
	_, err = svc.UpdateSettings(ctx, bob, true)
	if err != nil {
		t.Fatalf("bob re-enable receipts: %v", err)
	}
	var baselineSeq int64
	_ = pool.QueryRow(ctx, "SELECT receipt_baseline_sequence FROM conversation_members WHERE conversation_id = $1 AND user_id = $2", conv.ID, bob).
		Scan(&baselineSeq)
	if baselineSeq != 5 {
		t.Fatalf("expected pinned baseline 5, got %d", baselineSeq)
	}

	// Alice sends message 6
	m6, _ := svc.SendMessage(ctx, alice, conv.ID, messaging.NewUUID(), "Msg 6")

	// Bob reads message 6
	if err := svc.MarkRead(ctx, bob, conv.ID, m6.ID); err != nil {
		t.Fatalf("bob read m6: %v", err)
	}

	// Message 6 is marked read, but messages 4 and 5 remain NOT read (zero retroactive disclosure!)
	var m6Read bool
	_ = pool.QueryRow(ctx, "SELECT read_at IS NOT NULL FROM messages WHERE id = $1", m4.ID).Scan(&m4Read)
	_ = pool.QueryRow(ctx, "SELECT read_at IS NOT NULL FROM messages WHERE id = $1", m5.ID).Scan(&m5Read)
	_ = pool.QueryRow(ctx, "SELECT read_at IS NOT NULL FROM messages WHERE id = $1", m6.ID).Scan(&m6Read)
	if m4Read || m5Read || !m6Read {
		t.Fatalf("retroactive disclosure violated! m4=%v, m5=%v, m6=%v", m4Read, m5Read, m6Read)
	}
}

func TestDeliveryReceipts(t *testing.T) {
	pool := testdb.Pool(t)
	svc := messaging.NewService(pool)
	ctx := context.Background()

	alice := createTestUser(t, pool, "alice_deliv")
	bob := createTestUser(t, pool, "bob_deliv")
	followUser(t, pool, alice, bob)
	followUser(t, pool, bob, alice)

	conv, _, err := svc.GetOrCreateDirectConversation(ctx, alice, "bob_deliv")
	if err != nil {
		t.Fatalf("create conv: %v", err)
	}

	msg, err := svc.SendMessage(ctx, alice, conv.ID, messaging.NewUUID(), "Test delivery")
	if err != nil {
		t.Fatalf("send: %v", err)
	}

	// Sender cannot acknowledge delivery of their own message
	if err := svc.MarkDelivered(ctx, alice, conv.ID, msg.ID); !errors.Is(err, messaging.ErrForbidden) {
		t.Fatalf("alice mark delivered own msg: got %v, want ErrForbidden", err)
	}
	var delivered bool
	_ = pool.QueryRow(ctx, "SELECT delivered_at IS NOT NULL FROM messages WHERE id = $1", msg.ID).Scan(&delivered)
	if delivered {
		t.Fatalf("sender marking own message should not set delivered_at")
	}

	// Recipient marks delivered
	if err := svc.MarkDelivered(ctx, bob, conv.ID, msg.ID); err != nil {
		t.Fatalf("bob mark delivered: %v", err)
	}
	_ = pool.QueryRow(ctx, "SELECT delivered_at IS NOT NULL FROM messages WHERE id = $1", msg.ID).Scan(&delivered)
	if !delivered {
		t.Fatalf("expected delivered_at to be set")
	}

	// Idempotent retry produces no duplicate outbox events
	if err := svc.MarkDelivered(ctx, bob, conv.ID, msg.ID); err != nil {
		t.Fatalf("bob mark delivered retry: %v", err)
	}
	var delivEvents int
	_ = pool.QueryRow(ctx, "SELECT count(*) FROM outbox_events WHERE event_type = 'message.delivered'").Scan(&delivEvents)
	if delivEvents != 1 {
		t.Fatalf("expected exactly 1 delivered outbox event, got %d", delivEvents)
	}
}

func TestConcurrentMessageSends(t *testing.T) {
	pool := testdb.Pool(t)
	svc := messaging.NewService(pool)
	ctx := context.Background()

	alice := createTestUser(t, pool, "alice_conc")
	bob := createTestUser(t, pool, "bob_conc")
	followUser(t, pool, alice, bob)
	followUser(t, pool, bob, alice)

	conv, _, err := svc.GetOrCreateDirectConversation(ctx, alice, "bob_conc")
	if err != nil {
		t.Fatalf("create conv: %v", err)
	}

	const goroutines = 10
	var wg sync.WaitGroup
	errCh := make(chan error, goroutines)
	seqCh := make(chan int64, goroutines)

	for i := 0; i < goroutines; i++ {
		wg.Add(1)
		go func(idx int) {
			defer wg.Done()
			sender := alice
			if idx%2 == 1 {
				sender = bob
			}
			msg, err := svc.SendMessage(ctx, sender, conv.ID, messaging.NewUUID(), fmt.Sprintf("Concurrent %d", idx))
			if err != nil {
				errCh <- err
				return
			}
			seqCh <- msg.SequenceNum
		}(i)
	}

	wg.Wait()
	close(errCh)
	close(seqCh)

	for err := range errCh {
		t.Fatalf("concurrent send failed: %v", err)
	}

	seen := make(map[int64]bool)
	for seq := range seqCh {
		if seen[seq] {
			t.Fatalf("duplicate sequence number: %d", seq)
		}
		seen[seq] = true
	}

	if len(seen) != goroutines {
		t.Fatalf("expected %d distinct sequence numbers, got %d", goroutines, len(seen))
	}

	for i := int64(1); i <= goroutines; i++ {
		if !seen[i] {
			t.Fatalf("missing sequence number %d (gap in sequence allocation)", i)
		}
	}
}

func TestAuditPendingMessageIdempotency(t *testing.T) {
	pool := testdb.Pool(t)
	svc := messaging.NewService(pool)
	ctx := context.Background()

	alice := createTestUser(t, pool, "alice_pend_idem")
	_ = createTestUser(t, pool, "bob_pend_idem")

	conv, created, err := svc.GetOrCreateDirectConversation(ctx, alice, "bob_pend_idem")
	if err != nil || !created || conv.Status != "pending" {
		t.Fatalf("create pending conv: conv=%+v created=%v err=%v", conv, created, err)
	}

	// 1. Send first permitted message in pending conversation.
	clientMsg1 := messaging.NewUUID()
	msg1, err := svc.SendMessage(ctx, alice, conv.ID, clientMsg1, "First pending message")
	if err != nil {
		t.Fatalf("send 1st pending msg: %v", err)
	}
	if msg1.SequenceNum != 1 {
		t.Fatalf("expected sequence 1, got %d", msg1.SequenceNum)
	}

	// 2. Simulate lost response and retry with the same client_message_id.
	retry, err := svc.SendMessage(ctx, alice, conv.ID, clientMsg1, "First pending message")
	if err != nil {
		t.Fatalf("retry 1st pending msg: %v", err)
	}
	if retry.ID != msg1.ID || retry.SequenceNum != 1 || !retry.CreatedAt.Equal(msg1.CreatedAt) {
		t.Fatalf("retry returned different message: got %+v, want %+v", retry, msg1)
	}

	// Confirm no additional sequence number or outbox event was allocated.
	var lastSeq int64
	var msgCount, outboxCount int
	if err := pool.QueryRow(ctx, "SELECT last_message_sequence FROM conversations WHERE id = $1", conv.ID).Scan(&lastSeq); err != nil {
		t.Fatal(err)
	}
	if err := pool.QueryRow(ctx, "SELECT count(*) FROM messages WHERE conversation_id = $1", conv.ID).Scan(&msgCount); err != nil {
		t.Fatal(err)
	}
	if err := pool.QueryRow(ctx, "SELECT count(*) FROM outbox_events WHERE conversation_id = $1 AND event_type = 'message.created'", conv.ID).Scan(&outboxCount); err != nil {
		t.Fatal(err)
	}
	if lastSeq != 1 || msgCount != 1 || outboxCount != 1 {
		t.Fatalf("idempotency leaked allocations: lastSeq=%d msgCount=%d outboxCount=%d", lastSeq, msgCount, outboxCount)
	}

	// 3. Confirm a different second message is rejected.
	if _, err := svc.SendMessage(ctx, alice, conv.ID, messaging.NewUUID(), "Second distinct message"); !errors.Is(err, messaging.ErrPendingLimit) {
		t.Fatalf("expected ErrPendingLimit for second pending message, got %v", err)
	}
}

func TestAuditDeclinedConversationPolicy(t *testing.T) {
	pool := testdb.Pool(t)
	svc := messaging.NewService(pool)
	ctx := context.Background()

	alice := createTestUser(t, pool, "alice_dec_pol")
	bob := createTestUser(t, pool, "bob_dec_pol")

	conv, _, err := svc.GetOrCreateDirectConversation(ctx, alice, "bob_dec_pol")
	if err != nil {
		t.Fatal(err)
	}
	if _, err := svc.DeclineConversation(ctx, bob, conv.ID); err != nil {
		t.Fatal(err)
	}

	// Even if Alice and Bob later mutually follow each other, declined state must NEVER become accepted or pending,
	// and POST /v1/conversations/direct (GetOrCreateDirectConversation) rejects re-initiation by either participant with ErrDeclined.
	followUser(t, pool, alice, bob)
	followUser(t, pool, bob, alice)

	if _, _, err := svc.GetOrCreateDirectConversation(ctx, alice, "bob_dec_pol"); !errors.Is(err, messaging.ErrDeclined) {
		t.Fatalf("initiator get/create after decline: got %v, want ErrDeclined", err)
	}
	if _, _, err := svc.GetOrCreateDirectConversation(ctx, bob, "alice_dec_pol"); !errors.Is(err, messaging.ErrDeclined) {
		t.Fatalf("recipient get/create after decline: got %v, want ErrDeclined", err)
	}

	// GET /v1/conversations and GET /v1/conversations/{id} continue exposing declined status to both participants.
	for _, uid := range []string{alice, bob} {
		list, err := svc.ListConversations(ctx, uid)
		if err != nil {
			t.Fatalf("list conversations for %s: %v", uid, err)
		}
		if len(list) != 1 || list[0].ID != conv.ID || list[0].Status != "declined" {
			t.Fatalf("unexpected list for %s: %+v", uid, list)
		}
		got, err := svc.GetConversation(ctx, uid, conv.ID)
		if err != nil {
			t.Fatalf("get conversation for %s: %v", uid, err)
		}
		if got.Status != "declined" {
			t.Fatalf("expected declined status for %s, got %s", uid, got.Status)
		}
	}

	// Neither accept nor send can bypass declined state.
	if _, err := svc.AcceptConversation(ctx, bob, conv.ID); !errors.Is(err, messaging.ErrForbidden) {
		t.Fatalf("expected ErrForbidden accepting declined conv, got %v", err)
	}
	if _, err := svc.SendMessage(ctx, alice, conv.ID, messaging.NewUUID(), "bypass?"); !errors.Is(err, messaging.ErrDeclined) {
		t.Fatalf("expected ErrDeclined sending in declined conv, got %v", err)
	}
}

func TestAuditBlockSendAndCreateConcurrency(t *testing.T) {
	pool := testdb.Pool(t)
	svc := messaging.NewService(pool)
	ctx := context.Background()

	alice := createTestUser(t, pool, "alice_bs_conc")
	bob := createTestUser(t, pool, "bob_bs_conc")
	carol := createTestUser(t, pool, "carol_bs_conc")
	followUser(t, pool, alice, bob)
	followUser(t, pool, bob, alice)

	conv, _, err := svc.GetOrCreateDirectConversation(ctx, alice, "bob_bs_conc")
	if err != nil {
		t.Fatal(err)
	}

	// Session 1 acquires the pair advisory lock for (alice, bob) inside an explicit PG tx (simulating in-flight BlockUser).
	txBlock, err := pool.BeginTx(ctx, pgx.TxOptions{IsoLevel: pgx.ReadCommitted})
	if err != nil {
		t.Fatal(err)
	}
	defer txBlock.Rollback(ctx)

	_, err = txBlock.Exec(ctx,
		`SELECT pg_advisory_xact_lock(('x' || substr(md5(LEAST($1::text, $2::text) || ':' || GREATEST($1::text, $2::text)), 1, 16))::bit(64)::bigint)`,
		bob, alice,
	)
	if err != nil {
		t.Fatal(err)
	}

	// Session 2 tries SendMessage concurrently; it MUST wait on the pair advisory lock.
	sendDone := make(chan error, 1)
	go func() {
		_, err := svc.SendMessage(ctx, alice, conv.ID, messaging.NewUUID(), "race message")
		sendDone <- err
	}()

	select {
	case err := <-sendDone:
		t.Fatalf("SendMessage did not serialize on pair advisory lock; finished early with err=%v", err)
	case <-time.After(120 * time.Millisecond):
		// Expected: blocked waiting for Session 1's pair advisory lock.
	}

	// Session 1 commits the block.
	if _, err := txBlock.Exec(ctx, "INSERT INTO blocks (blocker_id, blocked_id) VALUES ($1, $2)", bob, alice); err != nil {
		t.Fatal(err)
	}
	if err := txBlock.Commit(ctx); err != nil {
		t.Fatal(err)
	}

	// Session 2 now wakes up and MUST observe the committed block and reject the send.
	if err := <-sendDone; !errors.Is(err, messaging.ErrBlocked) {
		t.Fatalf("concurrent SendMessage after Block commit: got %v, want ErrBlocked", err)
	}

	// Subsequent send after block commits is also rejected.
	if _, err := svc.SendMessage(ctx, alice, conv.ID, messaging.NewUUID(), "post-block message"); !errors.Is(err, messaging.ErrBlocked) {
		t.Fatalf("post-block SendMessage: got %v, want ErrBlocked", err)
	}

	// Verify 0 messages committed in conv.
	var msgCount int
	if err := pool.QueryRow(ctx, "SELECT count(*) FROM messages WHERE conversation_id = $1", conv.ID).Scan(&msgCount); err != nil {
		t.Fatal(err)
	}
	if msgCount != 0 {
		t.Fatalf("expected 0 messages committed after winning block, got %d", msgCount)
	}

	// Now test Conversation Creation vs Block concurrency on (alice, carol) where no conv exists yet.
	txBlock2, err := pool.BeginTx(ctx, pgx.TxOptions{IsoLevel: pgx.ReadCommitted})
	if err != nil {
		t.Fatal(err)
	}
	defer txBlock2.Rollback(ctx)

	_, err = txBlock2.Exec(ctx,
		`SELECT pg_advisory_xact_lock(('x' || substr(md5(LEAST($1::text, $2::text) || ':' || GREATEST($1::text, $2::text)), 1, 16))::bit(64)::bigint)`,
		carol, alice,
	)
	if err != nil {
		t.Fatal(err)
	}

	createDone := make(chan error, 1)
	go func() {
		_, _, err := svc.GetOrCreateDirectConversation(ctx, alice, "carol_bs_conc")
		createDone <- err
	}()

	select {
	case err := <-createDone:
		t.Fatalf("GetOrCreateDirectConversation did not serialize on pair advisory lock; finished early with err=%v", err)
	case <-time.After(120 * time.Millisecond):
	}

	if _, err := txBlock2.Exec(ctx, "INSERT INTO blocks (blocker_id, blocked_id) VALUES ($1, $2)", carol, alice); err != nil {
		t.Fatal(err)
	}
	if err := txBlock2.Commit(ctx); err != nil {
		t.Fatal(err)
	}

	if err := <-createDone; !errors.Is(err, messaging.ErrBlocked) {
		t.Fatalf("concurrent GetOrCreateDirectConversation after Block commit: got %v, want ErrBlocked", err)
	}

	var convCount int
	if err := pool.QueryRow(ctx, "SELECT count(*) FROM conversations WHERE (user_a_id = $1 AND user_b_id = $2) OR (user_a_id = $2 AND user_b_id = $1)", alice, carol).Scan(&convCount); err != nil {
		t.Fatal(err)
	}
	if convCount != 0 {
		t.Fatalf("expected 0 conversations created after winning block, got %d", convCount)
	}
}

func TestAuditOutboxAtomicityAndIdempotency(t *testing.T) {
	pool := testdb.Pool(t)
	svc := messaging.NewService(pool)
	ctx := context.Background()

	alice := createTestUser(t, pool, "alice_outbox")
	bob := createTestUser(t, pool, "bob_outbox")

	conv, _, err := svc.GetOrCreateDirectConversation(ctx, alice, "bob_outbox")
	if err != nil {
		t.Fatal(err)
	}

	// 1. Fault injection: force outbox_events insert failure to prove message + sequence roll back atomically.
	_, err = pool.Exec(ctx, `
		CREATE OR REPLACE FUNCTION fail_outbox_insert() RETURNS trigger AS $$
		BEGIN
			RAISE EXCEPTION 'simulated outbox failure';
		END;
		$$ LANGUAGE plpgsql;
		CREATE TRIGGER trg_fail_outbox BEFORE INSERT ON outbox_events FOR EACH ROW EXECUTE FUNCTION fail_outbox_insert();
	`)
	if err != nil {
		t.Fatal(err)
	}

	if _, err := svc.SendMessage(ctx, alice, conv.ID, messaging.NewUUID(), "Should rollback"); err == nil {
		t.Fatalf("expected SendMessage error on outbox trigger failure")
	}

	var msgCount int
	var lastSeq int64
	_ = pool.QueryRow(ctx, "SELECT count(*) FROM messages WHERE conversation_id = $1", conv.ID).Scan(&msgCount)
	_ = pool.QueryRow(ctx, "SELECT last_message_sequence FROM conversations WHERE id = $1", conv.ID).Scan(&lastSeq)
	if msgCount != 0 || lastSeq != 0 {
		t.Fatalf("atomicity violated after outbox failure: msgCount=%d lastSeq=%d", msgCount, lastSeq)
	}

	// Remove fault-injection trigger.
	if _, err := pool.Exec(ctx, "DROP TRIGGER trg_fail_outbox ON outbox_events; DROP FUNCTION fail_outbox_insert();"); err != nil {
		t.Fatal(err)
	}

	// 2. Normal send commits message + 1 outbox event.
	msg1, err := svc.SendMessage(ctx, alice, conv.ID, messaging.NewUUID(), "Atomic msg 1")
	if err != nil {
		t.Fatal(err)
	}

	// 3. Repeated AcceptConversation emits exactly 1 conversation.updated outbox event.
	if _, err := svc.AcceptConversation(ctx, bob, conv.ID); err != nil {
		t.Fatal(err)
	}
	if _, err := svc.AcceptConversation(ctx, bob, conv.ID); err != nil {
		t.Fatal(err)
	}
	var convUpdatedCount int
	_ = pool.QueryRow(ctx, "SELECT count(*) FROM outbox_events WHERE conversation_id = $1 AND event_type = 'conversation.updated'", conv.ID).Scan(&convUpdatedCount)
	if convUpdatedCount != 1 {
		t.Fatalf("expected 1 conversation.updated outbox event across duplicate accepts, got %d", convUpdatedCount)
	}

	// 4. Repeated MarkDelivered and MarkRead emit exactly 1 event each.
	if err := svc.MarkDelivered(ctx, bob, conv.ID, msg1.ID); err != nil {
		t.Fatal(err)
	}
	if err := svc.MarkDelivered(ctx, bob, conv.ID, msg1.ID); err != nil {
		t.Fatal(err)
	}
	if err := svc.MarkRead(ctx, bob, conv.ID, msg1.ID); err != nil {
		t.Fatal(err)
	}
	if err := svc.MarkRead(ctx, bob, conv.ID, msg1.ID); err != nil {
		t.Fatal(err)
	}

	var delivCount, readCount int
	_ = pool.QueryRow(ctx, "SELECT count(*) FROM outbox_events WHERE conversation_id = $1 AND event_type = 'message.delivered'", conv.ID).Scan(&delivCount)
	_ = pool.QueryRow(ctx, "SELECT count(*) FROM outbox_events WHERE conversation_id = $1 AND event_type = 'message.read'", conv.ID).Scan(&readCount)
	if delivCount != 1 || readCount != 1 {
		t.Fatalf("expected 1 delivered and 1 read outbox event, got deliv=%d read=%d", delivCount, readCount)
	}
}

func TestAuditAuthorizationBoundaries(t *testing.T) {
	pool := testdb.Pool(t)
	svc := messaging.NewService(pool)
	ctx := context.Background()

	alice := createTestUser(t, pool, "alice_authz")
	bob := createTestUser(t, pool, "bob_authz")
	eve := createTestUser(t, pool, "eve_authz")
	followUser(t, pool, alice, bob)
	followUser(t, pool, bob, alice)

	conv, _, err := svc.GetOrCreateDirectConversation(ctx, alice, "bob_authz")
	if err != nil {
		t.Fatal(err)
	}
	msg, err := svc.SendMessage(ctx, alice, conv.ID, messaging.NewUUID(), "Secret chat")
	if err != nil {
		t.Fatal(err)
	}

	// 1. Non-member (Eve) cannot read messages, inspect conversation, send, accept/decline, advance watermarks, or acknowledge delivery.
	if _, err := svc.GetConversation(ctx, eve, conv.ID); !errors.Is(err, messaging.ErrForbidden) {
		t.Fatalf("eve GetConversation: got %v, want ErrForbidden", err)
	}
	if _, err := svc.ListMessages(ctx, eve, conv.ID, "", "", 10); !errors.Is(err, messaging.ErrForbidden) {
		t.Fatalf("eve ListMessages: got %v, want ErrForbidden", err)
	}
	if _, err := svc.SendMessage(ctx, eve, conv.ID, messaging.NewUUID(), "Inject"); !errors.Is(err, messaging.ErrForbidden) {
		t.Fatalf("eve SendMessage: got %v, want ErrForbidden", err)
	}
	// Non-member MarkRead must fail with ErrForbidden whether messageID exists in conv or not (no existence oracle).
	if err := svc.MarkRead(ctx, eve, conv.ID, msg.ID); !errors.Is(err, messaging.ErrForbidden) {
		t.Fatalf("eve MarkRead existing msgID: got %v, want ErrForbidden", err)
	}
	if err := svc.MarkRead(ctx, eve, conv.ID, messaging.NewUUID()); !errors.Is(err, messaging.ErrForbidden) {
		t.Fatalf("eve MarkRead random msgID: got %v, want ErrForbidden", err)
	}
	if err := svc.MarkDelivered(ctx, eve, conv.ID, msg.ID); !errors.Is(err, messaging.ErrForbidden) {
		t.Fatalf("eve MarkDelivered: got %v, want ErrForbidden", err)
	}
	if _, err := svc.AcceptConversation(ctx, eve, conv.ID); !errors.Is(err, messaging.ErrForbidden) {
		t.Fatalf("eve AcceptConversation: got %v, want ErrForbidden", err)
	}
	if _, err := svc.DeclineConversation(ctx, eve, conv.ID); !errors.Is(err, messaging.ErrForbidden) {
		t.Fatalf("eve DeclineConversation: got %v, want ErrForbidden", err)
	}

	// 2. Sender (Alice) cannot acknowledge her own message as delivered.
	if err := svc.MarkDelivered(ctx, alice, conv.ID, msg.ID); !errors.Is(err, messaging.ErrForbidden) {
		t.Fatalf("alice MarkDelivered own msg: got %v, want ErrForbidden", err)
	}

	// 3. Blocked user cannot bypass blocking using existing conversation ID.
	if err := svc.BlockUser(ctx, alice, "bob_authz"); err != nil {
		t.Fatal(err)
	}
	if _, err := svc.SendMessage(ctx, bob, conv.ID, messaging.NewUUID(), "Blocked send"); !errors.Is(err, messaging.ErrBlocked) {
		t.Fatalf("bob SendMessage while blocked by alice: got %v, want ErrBlocked", err)
	}
	if _, err := svc.SendMessage(ctx, alice, conv.ID, messaging.NewUUID(), "Blocker send"); !errors.Is(err, messaging.ErrBlocked) {
		t.Fatalf("alice SendMessage while blocking bob: got %v, want ErrBlocked", err)
	}
}

func TestCatchupAfterPagination(t *testing.T) {
	pool := testdb.Pool(t)
	svc := messaging.NewService(pool)
	ctx := context.Background()

	alice := createTestUser(t, pool, "alice_catchup")
	bob := createTestUser(t, pool, "bob_catchup")
	eve := createTestUser(t, pool, "eve_catchup")
	followUser(t, pool, alice, bob)
	followUser(t, pool, bob, alice)
	followUser(t, pool, alice, eve)
	followUser(t, pool, eve, alice)

	conv, _, err := svc.GetOrCreateDirectConversation(ctx, alice, "bob_catchup")
	if err != nil {
		t.Fatalf("create conv alice/bob: %v", err)
	}
	otherConv, _, err := svc.GetOrCreateDirectConversation(ctx, alice, "eve_catchup")
	if err != nil {
		t.Fatalf("create conv alice/eve: %v", err)
	}
	otherMsg, err := svc.SendMessage(ctx, alice, otherConv.ID, messaging.NewUUID(), "Other conv msg")
	if err != nil {
		t.Fatalf("send other conv msg: %v", err)
	}

	// Send initial 2 messages, then 7 missed messages (seq 3..9).
	sent := make([]messaging.Message, 9)
	for i := range sent {
		m, sendErr := svc.SendMessage(ctx, alice, conv.ID, messaging.NewUUID(), fmt.Sprintf("Catchup %d", i+1))
		if sendErr != nil {
			t.Fatalf("send msg %d: %v", i+1, sendErr)
		}
		sent[i] = m
	}

	// Multi-page ?after=sent[1] (seq 2) with limit=3 -> [3,4,5], [6,7,8], [9].
	var caught []messaging.Message
	cursor := sent[1].ID
	var pages int
	for {
		page, listErr := svc.ListMessages(ctx, bob, conv.ID, "", cursor, 3)
		if listErr != nil {
			t.Fatalf("list after page %d: %v", pages, listErr)
		}
		pages++
		caught = append(caught, page.Messages...)
		if !page.HasMore {
			break
		}
		cursor = page.Messages[len(page.Messages)-1].ID
	}
	if pages != 3 || len(caught) != 7 {
		t.Fatalf("expected 3 pages and 7 messages, got pages=%d len=%d", pages, len(caught))
	}
	for i, m := range caught {
		wantSeq := int64(3 + i)
		if m.SequenceNum != wantSeq {
			t.Fatalf("caught[%d] seq = %d, want %d", i, m.SequenceNum, wantSeq)
		}
		if m.DeliveredAt != nil || m.ReadAt != nil {
			t.Fatalf("caught[%d] must not mark delivered/read during catchup: %+v", i, m)
		}
	}

	// Empty catch-up when already at head.
	emptyPage, err := svc.ListMessages(ctx, bob, conv.ID, "", sent[8].ID, 50)
	if err != nil {
		t.Fatalf("empty catchup: %v", err)
	}
	if len(emptyPage.Messages) != 0 || emptyPage.HasMore {
		t.Fatalf("expected empty catchup with hasMore=false, got %+v", emptyPage)
	}

	// Cross-conversation ?after cursor must be rejected.
	if _, err := svc.ListMessages(ctx, bob, conv.ID, "", otherMsg.ID, 50); !errors.Is(err, messaging.ErrInvalidCursor) {
		t.Fatalf("cross-conversation cursor: got %v, want ErrInvalidCursor", err)
	}

	// Non-member with valid cursor fails closed with ErrForbidden.
	if _, err := svc.ListMessages(ctx, eve, conv.ID, "", sent[1].ID, 50); !errors.Is(err, messaging.ErrForbidden) {
		t.Fatalf("non-member catchup: got %v, want ErrForbidden", err)
	}
}

func TestDeliveryWatermarksSliceD(t *testing.T) {
	pool := testdb.Pool(t)
	svc := messaging.NewService(pool)
	ctx := context.Background()

	alice := createTestUser(t, pool, "alice_deliv_wm")
	bob := createTestUser(t, pool, "bob_deliv_wm")
	eve := createTestUser(t, pool, "eve_deliv_wm")
	followUser(t, pool, alice, bob)
	followUser(t, pool, bob, alice)

	conv, _, err := svc.GetOrCreateDirectConversation(ctx, alice, "bob_deliv_wm")
	if err != nil {
		t.Fatalf("create conv: %v", err)
	}

	assertMemberState := func(userID string, wantDelivSeq, wantReadSeq, wantReceiptSeq int64) {
		t.Helper()
		var gotDeliv, gotRead, gotReceipt int64
		if qErr := pool.QueryRow(ctx,
			`SELECT delivered_sequence, last_read_sequence, receipt_sequence
			 FROM conversation_members WHERE conversation_id = $1 AND user_id = $2`,
			conv.ID, userID,
		).Scan(&gotDeliv, &gotRead, &gotReceipt); qErr != nil {
			t.Fatalf("query member %s: %v", userID, qErr)
		}
		if gotDeliv != wantDelivSeq || gotRead != wantReadSeq || gotReceipt != wantReceiptSeq {
			t.Fatalf("member %s state = (deliv=%d, read=%d, receipt=%d), want (%d, %d, %d)",
				userID, gotDeliv, gotRead, gotReceipt, wantDelivSeq, wantReadSeq, wantReceiptSeq)
		}
	}

	// Empty conversation: future sequence 1 is rejected cleanly.
	var ve *messaging.ValidationError
	if err := svc.MarkDeliveredUpTo(ctx, bob, conv.ID, 1); !errors.As(err, &ve) {
		t.Fatalf("empty conv seq 1: got %v, want ValidationError", err)
	}

	// 1. Alice sends seq 1. Fetching messages must NOT silently mark it delivered.
	m1, err := svc.SendMessage(ctx, alice, conv.ID, messaging.NewUUID(), "Msg 1")
	if err != nil {
		t.Fatal(err)
	}
	pageBefore, err := svc.ListMessages(ctx, bob, conv.ID, "", "", 10)
	if err != nil {
		t.Fatal(err)
	}
	if len(pageBefore.Messages) != 1 || pageBefore.Messages[0].DeliveredAt != nil {
		t.Fatalf("ListMessages silently marked delivered: %+v", pageBefore.Messages)
	}
	assertMemberState(bob, 0, 0, 0)

	// 2. Non-member and invalid/negative/future sequences fail closed without DB side effects.
	if err := svc.MarkDeliveredUpTo(ctx, eve, conv.ID, 1); !errors.Is(err, messaging.ErrForbidden) {
		t.Fatalf("eve valid seq: got %v, want ErrForbidden", err)
	}
	if err := svc.MarkDeliveredUpTo(ctx, eve, conv.ID, 999); !errors.Is(err, messaging.ErrForbidden) {
		t.Fatalf("eve future seq (no oracle): got %v, want ErrForbidden", err)
	}
	for _, badSeq := range []int64{0, -1, -42, 2} {
		if err := svc.MarkDeliveredUpTo(ctx, bob, conv.ID, badSeq); !errors.As(err, &ve) {
			t.Fatalf("seq %d: got %v, want ValidationError", badSeq, err)
		}
	}
	if err := svc.MarkDeliveredUpTo(ctx, bob, "not-a-uuid", 1); !errors.As(err, &ve) {
		t.Fatalf("invalid conv uuid: got %v, want ValidationError", err)
	}

	// 3. Alice (sender) cannot mark her own seq 1 as delivered.
	if err := svc.MarkDeliveredUpTo(ctx, alice, conv.ID, 1); err != nil {
		t.Fatalf("alice own seq 1: %v", err)
	}
	var m1Deliv, m1Read *time.Time
	_ = pool.QueryRow(ctx, "SELECT delivered_at, read_at FROM messages WHERE id = $1", m1.ID).Scan(&m1Deliv, &m1Read)
	if m1Deliv != nil || m1Read != nil {
		t.Fatalf("sender ack mutated own message timestamps: deliv=%v read=%v", m1Deliv, m1Read)
	}
	var outboxCount int
	_ = pool.QueryRow(ctx, "SELECT count(*) FROM outbox_events WHERE event_type = 'message.delivered' AND conversation_id = $1", conv.ID).Scan(&outboxCount)
	if outboxCount != 0 {
		t.Fatalf("sender ack should emit 0 delivered events, got %d", outboxCount)
	}

	// 4. Bob acknowledges 1 incoming message (seq 1). Read state stays untouched.
	if err := svc.MarkDeliveredUpTo(ctx, bob, conv.ID, 1); err != nil {
		t.Fatalf("bob ack seq 1: %v", err)
	}
	assertMemberState(bob, 1, 0, 0)
	_ = pool.QueryRow(ctx, "SELECT delivered_at, read_at FROM messages WHERE id = $1", m1.ID).Scan(&m1Deliv, &m1Read)
	if m1Deliv == nil || m1Read != nil {
		t.Fatalf("expected m1 delivered!=nil, read==nil; got deliv=%v read=%v", m1Deliv, m1Read)
	}
	_ = pool.QueryRow(ctx, "SELECT count(*) FROM outbox_events WHERE event_type = 'message.delivered' AND conversation_id = $1", conv.ID).Scan(&outboxCount)
	if outboxCount != 1 {
		t.Fatalf("expected 1 delivered event after seq 1 ack, got %d", outboxCount)
	}

	// 5. Alice sends seq 2, 3 and Bob sends seq 4; Bob misses 2,3 via offline catchup and acks up to 4.
	// Only incoming (2, 3) become delivered; Bob's own seq 4 stays delivered_at = NULL.
	m2, _ := svc.SendMessage(ctx, alice, conv.ID, messaging.NewUUID(), "Msg 2")
	m3, _ := svc.SendMessage(ctx, alice, conv.ID, messaging.NewUUID(), "Msg 3")
	m4Bob, _ := svc.SendMessage(ctx, bob, conv.ID, messaging.NewUUID(), "Bob own 4")

	catchupPage, err := svc.ListMessages(ctx, bob, conv.ID, "", m1.ID, 50)
	if err != nil {
		t.Fatal(err)
	}
	if len(catchupPage.Messages) != 3 {
		t.Fatalf("expected 3 caught-up messages, got %d", len(catchupPage.Messages))
	}
	for _, m := range catchupPage.Messages {
		if m.DeliveredAt != nil || m.ReadAt != nil {
			t.Fatalf("catch-up must not silently mark delivered/read: %+v", m)
		}
	}

	// Bob disables read receipts: delivery watermark ack STILL marks delivered and emits message.delivered.
	if _, err := svc.UpdateSettings(ctx, bob, false); err != nil {
		t.Fatal(err)
	}
	if err := svc.MarkDeliveredUpTo(ctx, bob, conv.ID, 4); err != nil {
		t.Fatalf("bob ack up to 4: %v", err)
	}
	// Bob's own send of seq 4 advanced his private read watermark to 4 (existing SendMessage behaviour).
	assertMemberState(bob, 4, 4, 0)

	for _, id := range []string{m2.ID, m3.ID} {
		var d, r *time.Time
		_ = pool.QueryRow(ctx, "SELECT delivered_at, read_at FROM messages WHERE id = $1", id).Scan(&d, &r)
		if d == nil || r != nil {
			t.Fatalf("incoming %s: want delivered!=nil, read==nil; got deliv=%v read=%v", id, d, r)
		}
	}
	var m4Deliv *time.Time
	_ = pool.QueryRow(ctx, "SELECT delivered_at FROM messages WHERE id = $1", m4Bob.ID).Scan(&m4Deliv)
	if m4Deliv != nil {
		t.Fatalf("bob's own msg 4 must remain delivered_at=NULL when bob acks up to 4")
	}

	_ = pool.QueryRow(ctx, "SELECT count(*) FROM outbox_events WHERE event_type = 'message.delivered' AND conversation_id = $1", conv.ID).Scan(&outboxCount)
	if outboxCount != 2 {
		t.Fatalf("expected 2 delivered events total (batch emitted 1 event), got %d", outboxCount)
	}

	// 6. Repeated and lower watermarks are idempotent & monotonic (0 extra outbox events).
	if err := svc.MarkDeliveredUpTo(ctx, bob, conv.ID, 4); err != nil {
		t.Fatalf("repeat seq 4: %v", err)
	}
	if err := svc.MarkDeliveredUpTo(ctx, bob, conv.ID, 2); err != nil {
		t.Fatalf("lower seq 2: %v", err)
	}
	assertMemberState(bob, 4, 4, 0)
	_ = pool.QueryRow(ctx, "SELECT count(*) FROM outbox_events WHERE event_type = 'message.delivered' AND conversation_id = $1", conv.ID).Scan(&outboxCount)
	if outboxCount != 2 {
		t.Fatalf("expected still 2 delivered events after repeat/lower, got %d", outboxCount)
	}

	// 7. Concurrency: multiple parallel acknowledgements + concurrent send never go backwards or corrupt state.
	msgs := make([]messaging.Message, 6)
	for i := range msgs {
		msgs[i], err = svc.SendMessage(ctx, alice, conv.ID, messaging.NewUUID(), fmt.Sprintf("Concurrent %d", 5+i))
		if err != nil {
			t.Fatal(err)
		}
	}
	var wg sync.WaitGroup
	errs := make(chan error, 14)
	for _, seqNum := range []int64{5, 7, 10, 6, 9, 8, 10, 7, 5, 10} {
		wg.Add(1)
		go func(target int64) {
			defer wg.Done()
			errs <- svc.MarkDeliveredUpTo(ctx, bob, conv.ID, target)
		}(seqNum)
	}
	wg.Add(1)
	go func() {
		defer wg.Done()
		_, sendErr := svc.SendMessage(ctx, alice, conv.ID, messaging.NewUUID(), "Concurrent 11")
		errs <- sendErr
	}()
	wg.Wait()
	close(errs)
	for e := range errs {
		if e != nil {
			t.Fatalf("concurrent watermark/send error: %v", e)
		}
	}
	assertMemberState(bob, 10, 4, 0)
	var undeliveredUpTo10 int
	_ = pool.QueryRow(ctx,
		`SELECT count(*) FROM messages
		 WHERE conversation_id = $1 AND sender_id = $2 AND sequence_num <= 10 AND delivered_at IS NULL`,
		conv.ID, alice,
	).Scan(&undeliveredUpTo10)
	if undeliveredUpTo10 != 0 {
		t.Fatalf("expected 0 undelivered incoming msgs <= 10, got %d", undeliveredUpTo10)
	}
}

// P0.3 Slice E: own-device read synchronization (conversation.read) and its privacy rules.
func TestCrossDeviceReadSyncSliceE(t *testing.T) {
	for _, receipts := range []bool{true, false} {
		receipts := receipts
		name := "receipts_enabled"
		if !receipts {
			name = "receipts_disabled"
		}
		t.Run(name, func(t *testing.T) {
			pool := testdb.Pool(t)
			svc := messaging.NewService(pool)
			ctx := context.Background()

			alice := createTestUser(t, pool, "alice_xdev_"+name)
			bob := createTestUser(t, pool, "bob_xdev_"+name)
			carol := createTestUser(t, pool, "carol_xdev_"+name)
			for _, p := range [][2]string{{alice, bob}, {bob, alice}, {bob, carol}, {carol, bob}} {
				followUser(t, pool, p[0], p[1])
			}
			conv, _, err := svc.GetOrCreateDirectConversation(ctx, alice, "bob_xdev_"+name)
			if err != nil {
				t.Fatal(err)
			}
			other, _, err := svc.GetOrCreateDirectConversation(ctx, bob, "carol_xdev_"+name)
			if err != nil {
				t.Fatal(err)
			}
			if _, err := svc.UpdateSettings(ctx, bob, receipts); err != nil {
				t.Fatal(err)
			}

			send := func(from, text string) messaging.Message {
				t.Helper()
				m, err := svc.SendMessage(ctx, from, conv.ID, messaging.NewUUID(), text)
				if err != nil {
					t.Fatalf("send %q: %v", text, err)
				}
				return m
			}
			// syncEvents returns the sequence numbers of conversation.read events queued for one
			// user in conv, in outbox order. Targets must be exactly that one user.
			syncEvents := func(user string) []int64 {
				t.Helper()
				rows, err := pool.Query(ctx,
					`SELECT payload FROM outbox_events
					 WHERE event_type = 'conversation.read' AND conversation_id = $1 AND target_user_ids = ARRAY[$2::uuid]
					 ORDER BY id`, conv.ID, user)
				if err != nil {
					t.Fatal(err)
				}
				defer rows.Close()
				var seqs []int64
				for rows.Next() {
					var raw []byte
					if err := rows.Scan(&raw); err != nil {
						t.Fatal(err)
					}
					var env struct {
						Type    string `json:"type"`
						Payload struct {
							ConversationID string `json:"conversationId"`
							MessageID      string `json:"messageId"`
							SequenceNum    int64  `json:"sequenceNum"`
							ReadAt         string `json:"readAt"`
							UserID         string `json:"userId"`
						} `json:"payload"`
					}
					if err := json.Unmarshal(raw, &env); err != nil {
						t.Fatal(err)
					}
					if env.Type != "conversation.read" || env.Payload.ConversationID != conv.ID ||
						env.Payload.MessageID == "" || env.Payload.ReadAt == "" || env.Payload.UserID != "" {
						t.Fatalf("malformed conversation.read payload: %s", raw)
					}
					seqs = append(seqs, env.Payload.SequenceNum)
				}
				if err := rows.Err(); err != nil {
					t.Fatal(err)
				}
				return seqs
			}
			count := func(query string, args ...any) int {
				t.Helper()
				var n int
				if err := pool.QueryRow(ctx, query, args...).Scan(&n); err != nil {
					t.Fatal(err)
				}
				return n
			}
			peerReadEvents := func() int {
				return count(`SELECT count(*) FROM outbox_events WHERE event_type = 'message.read' AND conversation_id = $1`, conv.ID)
			}
			member := func(user string) (read, delivered int64) {
				t.Helper()
				if err := pool.QueryRow(ctx,
					`SELECT last_read_sequence, delivered_sequence FROM conversation_members WHERE conversation_id = $1 AND user_id = $2`,
					conv.ID, user).Scan(&read, &delivered); err != nil {
					t.Fatal(err)
				}
				return
			}
			equal := func(got, want []int64, what string) {
				t.Helper()
				if fmt.Sprint(got) != fmt.Sprint(want) {
					t.Fatalf("%s = %v, want %v", what, got, want)
				}
			}

			m1, m2, m3 := send(alice, "1"), send(alice, "2"), send(alice, "3")
			equal(syncEvents(bob), nil, "bob sync events before any read")

			// 1. Bob reads up to 2: ONE own-device event, targeted only at Bob, whatever the receipt setting.
			if err := svc.MarkRead(ctx, bob, conv.ID, m2.ID); err != nil {
				t.Fatal(err)
			}
			equal(syncEvents(bob), []int64{2}, "bob sync events after reading 2")
			equal(syncEvents(alice), nil, "alice must never get bob's own-device sync event")
			wantPeer := 0
			if receipts {
				wantPeer = 1
			}
			if got := peerReadEvents(); got != wantPeer {
				t.Fatalf("peer message.read events = %d, want %d (receipts=%v)", got, wantPeer, receipts)
			}

			// 2. Repeated and lower (out-of-order) acknowledgements change nothing and emit nothing.
			for _, id := range []string{m2.ID, m1.ID, m2.ID} {
				if err := svc.MarkRead(ctx, bob, conv.ID, id); err != nil {
					t.Fatal(err)
				}
			}
			equal(syncEvents(bob), []int64{2}, "bob sync events after repeat/lower reads")
			if r, _ := member(bob); r != 2 {
				t.Fatalf("watermark went backwards: last_read=%d, want 2", r)
			}

			// 3. Advancing again emits again. Read and delivery stay separate.
			if err := svc.MarkRead(ctx, bob, conv.ID, m3.ID); err != nil {
				t.Fatal(err)
			}
			equal(syncEvents(bob), []int64{2, 3}, "bob sync events after reading 3")
			if r, d := member(bob); r != 3 || d != 0 {
				t.Fatalf("reading must not touch delivery: last_read=%d delivered=%d, want 3 and 0", r, d)
			}
			if err := svc.MarkDeliveredUpTo(ctx, bob, conv.ID, 3); err != nil {
				t.Fatal(err)
			}
			equal(syncEvents(bob), []int64{2, 3}, "delivery ack must not emit read sync")
			if r, d := member(bob); r != 3 || d != 3 {
				t.Fatalf("after delivery ack: last_read=%d delivered=%d, want 3 and 3", r, d)
			}

			// 4. Concurrent reads in scrambled order: watermark ends at the max and the events a
			// device would see are strictly increasing with no duplicates.
			var later []messaging.Message
			for i := 4; i <= 9; i++ {
				later = append(later, send(alice, fmt.Sprint(i)))
			}
			var wg sync.WaitGroup
			errs := make(chan error, 12)
			for _, i := range []int{3, 5, 1, 4, 2, 0, 5, 3, 1} { // indexes into later = seq 4..9
				wg.Add(1)
				go func(id string) {
					defer wg.Done()
					errs <- svc.MarkRead(ctx, bob, conv.ID, id)
				}(later[i].ID)
			}
			wg.Wait()
			close(errs)
			for e := range errs {
				if e != nil {
					t.Fatalf("concurrent read: %v", e)
				}
			}
			if r, _ := member(bob); r != 9 {
				t.Fatalf("after concurrent reads last_read=%d, want 9", r)
			}
			evs := syncEvents(bob)
			if len(evs) < 3 || evs[len(evs)-1] != 9 {
				t.Fatalf("sync events after concurrency = %v, want to end at 9", evs)
			}
			for i := 1; i < len(evs); i++ {
				if evs[i] <= evs[i-1] {
					t.Fatalf("sync events not strictly increasing: %v", evs)
				}
			}
			before := len(evs)

			// 5. Replying implicitly reads what came before: Bob's other devices are told, once.
			send(alice, "10")
			reply := send(bob, "reply")
			evs = syncEvents(bob)
			if len(evs) != before+1 || evs[len(evs)-1] != reply.SequenceNum {
				t.Fatalf("reply with unread incoming should emit one sync event at seq %d, got %v", reply.SequenceNum, evs)
			}
			send(bob, "second reply, nothing unread") // no unread -> no event
			if got := len(syncEvents(bob)); got != before+1 {
				t.Fatalf("reply with nothing unread must not emit, events=%d want %d", got, before+1)
			}
			equal(syncEvents(alice), nil, "alice has read nothing new yet")
			send(alice, "alice replies to bob's reply") // alice had unread bob messages
			if got := syncEvents(alice); len(got) != 1 {
				t.Fatalf("alice sending over unread should emit exactly one sync event, got %v", got)
			}
			equal(syncEvents(carol), nil, "third user must receive nothing")

			// 6. A device that was offline reconnects and refetches: the server state is the truth.
			send(alice, "while device 2 is offline")
			listUnread := func() int64 {
				t.Helper()
				convs, err := svc.ListConversations(ctx, bob)
				if err != nil {
					t.Fatal(err)
				}
				for _, c := range convs {
					if c.ID == conv.ID {
						return c.UnreadCount
					}
				}
				t.Fatal("conversation missing from list")
				return -1
			}
			if got := listUnread(); got != 2 {
				t.Fatalf("offline device would see unread=%d, want 2", got)
			}
			latest := send(alice, "latest")
			if err := svc.MarkRead(ctx, bob, conv.ID, latest.ID); err != nil {
				t.Fatal(err)
			}
			if got := listUnread(); got != 0 {
				t.Fatalf("reconnecting device must see unread=0 after another device read, got %d", got)
			}

			// 7. Authorization and validation: nothing changes, nothing is emitted.
			beforeRead, _ := member(bob)
			otherMsg, err := svc.SendMessage(ctx, carol, other.ID, messaging.NewUUID(), "elsewhere")
			if err != nil {
				t.Fatal(err)
			}
			beforeAll := count(`SELECT count(*) FROM outbox_events WHERE event_type = 'conversation.read'`)
			if err := svc.MarkRead(ctx, carol, conv.ID, m1.ID); !errors.Is(err, messaging.ErrForbidden) {
				t.Fatalf("non-member read: got %v, want ErrForbidden", err)
			}
			if err := svc.MarkRead(ctx, bob, conv.ID, otherMsg.ID); !errors.Is(err, messaging.ErrInvalidCursor) {
				t.Fatalf("message from another conversation: got %v, want ErrInvalidCursor", err)
			}
			if err := svc.MarkRead(ctx, bob, conv.ID, messaging.NewUUID()); !errors.Is(err, messaging.ErrInvalidCursor) {
				t.Fatalf("unknown message: got %v, want ErrInvalidCursor", err)
			}
			var ve *messaging.ValidationError
			if err := svc.MarkRead(ctx, bob, conv.ID, "not-a-uuid"); !errors.As(err, &ve) {
				t.Fatalf("bad message id: got %v, want ValidationError", err)
			}
			if err := svc.MarkRead(ctx, bob, "not-a-uuid", m1.ID); !errors.As(err, &ve) {
				t.Fatalf("bad conversation id: got %v, want ValidationError", err)
			}
			if got := count(`SELECT count(*) FROM outbox_events WHERE event_type = 'conversation.read'`); got != beforeAll {
				t.Fatalf("rejected reads emitted %d sync events", got-beforeAll)
			}
			if r, _ := member(bob); r != beforeRead {
				t.Fatalf("rejected reads moved the watermark %d -> %d", beforeRead, r)
			}

			// 8. No leakage: every sync event stays in its own conversation and targets one member.
			if n := count(`SELECT count(*) FROM outbox_events
				WHERE event_type = 'conversation.read'
				  AND (cardinality(target_user_ids) <> 1
				       OR payload->'payload'->>'conversationId' <> conversation_id::text
				       OR target_user_ids[1] NOT IN (SELECT user_id FROM conversation_members WHERE conversation_id = outbox_events.conversation_id))`); n != 0 {
				t.Fatalf("%d sync events leak across users or conversations", n)
			}
			if n := count(`SELECT count(*) FROM outbox_events WHERE conversation_id = $1 AND event_type = 'conversation.read' AND target_user_ids @> ARRAY[$2::uuid]`, other.ID, bob); n != 0 {
				t.Fatalf("bob's unrelated conversation received %d sync events", n)
			}
		})
	}
}

func TestDeleteMessageRemovesTextForEveryone(t *testing.T) {
	pool := testdb.Pool(t)
	svc := messaging.NewService(pool)
	ctx := context.Background()

	ana := createTestUser(t, pool, "ana_delmsg")
	ben := createTestUser(t, pool, "ben_delmsg")
	eve := createTestUser(t, pool, "eve_delmsg")

	// A request whose only message is then accepted: the accept event carries
	// that message as its preview.
	conv, _, err := svc.GetOrCreateDirectConversation(ctx, ana, "ben_delmsg")
	if err != nil {
		t.Fatalf("open chat: %v", err)
	}
	secret, err := svc.SendMessage(ctx, ana, conv.ID, messaging.NewUUID(), "secret text")
	if err != nil {
		t.Fatalf("send: %v", err)
	}
	if _, err := svc.AcceptConversation(ctx, ben, conv.ID); err != nil {
		t.Fatalf("accept: %v", err)
	}
	var previews int
	if err := pool.QueryRow(ctx, `SELECT count(*) FROM outbox_events
		WHERE event_type = 'conversation.updated' AND payload::text LIKE '%secret text%'`).Scan(&previews); err != nil {
		t.Fatal(err)
	}
	if previews == 0 {
		t.Fatal("test setup: expected the accept event to carry the message preview")
	}
	keep, err := svc.SendMessage(ctx, ben, conv.ID, messaging.NewUUID(), "reply")
	if err != nil {
		t.Fatalf("send reply: %v", err)
	}

	// Nobody but the sender can delete: not the peer, not a stranger.
	for name, caller := range map[string]string{"peer": ben, "stranger": eve} {
		if err := svc.DeleteMessage(ctx, caller, conv.ID, secret.ID); !errors.Is(err, messaging.ErrNotFound) {
			t.Fatalf("%s delete: want ErrNotFound, got %v", name, err)
		}
	}
	// Upper case on purpose: cleanup must match the stored lower-case form.
	if err := svc.DeleteMessage(ctx, ana, strings.ToUpper(conv.ID), strings.ToUpper(secret.ID)); err != nil {
		t.Fatalf("sender delete: %v", err)
	}
	if err := svc.DeleteMessage(ctx, ana, conv.ID, secret.ID); !errors.Is(err, messaging.ErrNotFound) {
		t.Fatalf("second delete: want ErrNotFound, got %v", err)
	}

	// The text is gone from every table, not only hidden.
	var n int
	if err := pool.QueryRow(ctx, `SELECT
		(SELECT count(*) FROM messages WHERE content = 'secret text') +
		(SELECT count(*) FROM outbox_events WHERE payload::text LIKE '%secret text%')`).Scan(&n); err != nil {
		t.Fatalf("count: %v", err)
	}
	if n != 0 {
		t.Fatalf("deleted text still stored in %d rows", n)
	}

	// The accept event survives, without the preview.
	var updates int
	if err := pool.QueryRow(ctx, `SELECT count(*) FROM outbox_events
		WHERE event_type = 'conversation.updated' AND conversation_id = $1`, conv.ID).Scan(&updates); err != nil {
		t.Fatal(err)
	}
	if updates == 0 {
		t.Fatal("redaction must keep the status change event")
	}

	// Both people are told, and the other message survives.
	var targets []string
	if err := pool.QueryRow(ctx, `SELECT target_user_ids::text[] FROM outbox_events
		WHERE event_type = 'message.deleted' AND payload -> 'payload' ->> 'messageId' = $1`, secret.ID).Scan(&targets); err != nil {
		t.Fatalf("deleted event: %v", err)
	}
	if len(targets) != 2 {
		t.Fatalf("deleted event should reach both people, got %v", targets)
	}
	page, err := svc.ListMessages(ctx, ben, conv.ID, "", "", 50)
	if err != nil {
		t.Fatalf("list: %v", err)
	}
	if len(page.Messages) != 1 || page.Messages[0].ID != keep.ID {
		t.Fatalf("want only the reply left, got %+v", page.Messages)
	}

	// Deleting an account takes its chats with it, for both people, and the
	// two-member trigger does not block the cascade.
	if _, err := pool.Exec(ctx, `DELETE FROM users WHERE id = $1`, ben); err != nil {
		t.Fatalf("delete account with chats: %v", err)
	}
	if _, err := svc.GetConversation(ctx, ana, conv.ID); !errors.Is(err, messaging.ErrNotFound) {
		t.Fatalf("chat should be gone after the peer deletes their account, got %v", err)
	}
}
