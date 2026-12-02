import { describe, expect, it } from "vitest";

import type { Conversation, Message } from "./flows";
import { initialMessagingState, messagingReducer, type MessagingState, type UiMessage } from "./state";

// P0.3 slice G: the peer's delivered/read acknowledgement can reach the sender over the socket
// before the HTTP send response does. Every ordering must end in the same, correct state.

const ME = "11111111-1111-4111-8111-111111111111";
const BOB = "22222222-2222-4222-8222-222222222222";
const CONV = "33333333-3333-4333-8333-333333333333";

const conversation: Conversation = {
  id: CONV,
  type: "direct",
  status: "accepted",
  initiatedBy: ME,
  lastMessageSequence: 0,
  peer: { id: BOB, username: "bob", displayName: null, bio: null, avatarUrl: null },
  unreadCount: 0,
  updatedAt: "2026-11-25T08:00:00Z",
  createdAt: "2026-11-20T08:00:00Z",
};

const idFor = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const clientFor = (n: number) => `10000000-0000-4000-8000-${String(n).padStart(12, "0")}`;

/** The message as the server returns it from POST /messages: created, not yet acknowledged. */
const serverMsg = (n: number, overrides: Partial<Message> = {}): Message => ({
  id: idFor(n),
  conversationId: CONV,
  senderId: ME,
  clientMessageId: clientFor(n),
  content: `msg ${n}`,
  sequenceNum: n,
  createdAt: `2026-11-25T10:00:0${n}Z`,
  ...overrides,
});

const optimistic = (n: number): UiMessage => ({
  id: `opt-${clientFor(n)}`,
  conversationId: CONV,
  senderId: ME,
  clientMessageId: clientFor(n),
  content: `msg ${n}`,
  sequenceNum: 0,
  createdAt: `2026-11-25T10:00:0${n}Z`,
  deliveryStatus: "sending",
  isOptimistic: true,
});

type Action = Parameters<typeof messagingReducer>[1];
const run = (s: MessagingState, ...actions: Action[]) => actions.reduce(messagingReducer, s);
const start = (): MessagingState => ({ ...initialMessagingState, currentUserId: ME, conversations: [conversation], activeConversationId: CONV });

const send = (n: number): Action => ({ type: "OPTIMISTIC_MESSAGE_ENQUEUE", conversationId: CONV, optimisticMessage: optimistic(n) });
const confirm = (n: number, overrides: Partial<Message> = {}): Action => ({
  type: "OPTIMISTIC_MESSAGE_CONFIRMED",
  conversationId: CONV,
  clientMessageId: clientFor(n),
  confirmedMessage: serverMsg(n, overrides),
});
// The server's delivered event carries the peer's watermark: everything up to sequence n.
const delivered = (n: number): Action => ({
  type: "REALTIME_MESSAGE_DELIVERED",
  payload: { conversationId: CONV, messageId: idFor(n), sequenceNum: n, userId: BOB },
});
const deliveredUpTo = delivered;
const read = (n: number): Action => ({
  type: "REALTIME_MESSAGE_READ",
  payload: { conversationId: CONV, userId: BOB, messageId: idFor(n), sequenceNum: n, readAt: "2026-11-25T10:05:00Z" },
});

const list = (s: MessagingState) => s.messages[CONV] ?? [];
const status = (s: MessagingState, n: number) => list(s).find((m) => m.clientMessageId === clientFor(n))?.deliveryStatus;
const expectNoDuplicates = (s: MessagingState, expected: number) => {
  expect(list(s)).toHaveLength(expected);
  expect(new Set(list(s).map((m) => m.clientMessageId)).size).toBe(expected);
  expect(list(s).filter((m) => m.isOptimistic)).toHaveLength(0);
};

describe("send acknowledgement ordering (P0.3 slice G)", () => {
  it("control: HTTP response first, then the acknowledgement", () => {
    const s = run(start(), send(1), confirm(1), delivered(1));
    expect(status(s, 1)).toBe("delivered");
    expectNoDuplicates(s, 1);
  });

  it("delivered acknowledgement BEFORE the HTTP response ends as delivered", () => {
    const s = run(start(), send(1), delivered(1), confirm(1));
    expect(status(s, 1)).toBe("delivered");
    expectNoDuplicates(s, 1);
  });

  it("read acknowledgement BEFORE the HTTP response ends as read", () => {
    const s = run(start(), send(1), delivered(1), read(1), confirm(1));
    expect(status(s, 1)).toBe("read");
    expectNoDuplicates(s, 1);
  });

  it("read with no earlier delivered event (peer read it immediately) ends as read", () => {
    const s = run(start(), send(1), read(1), confirm(1));
    expect(status(s, 1)).toBe("read");
  });

  it("duplicate and repeated acknowledgements, before and after the response, change nothing", () => {
    const s = run(start(), send(1), delivered(1), delivered(1), confirm(1), delivered(1), read(1), read(1), delivered(1));
    expect(status(s, 1)).toBe("read");
    expectNoDuplicates(s, 1);
  });

  it("a stale delivered event never downgrades a read message", () => {
    const s = run(start(), send(1), read(1), delivered(1), confirm(1));
    expect(status(s, 1)).toBe("read");
  });

  it("concurrent sends with no acknowledgement stay sent, in order, without duplicates", () => {
    const s = run(start(), send(1), send(2), confirm(2), confirm(1));
    expect(status(s, 1)).toBe("sent");
    expect(status(s, 2)).toBe("sent");
    expectNoDuplicates(s, 2);
    expect(list(s).map((m) => m.sequenceNum)).toEqual([1, 2]);
  });

  it("concurrent sends: an up-to-sequence acknowledgement before either response covers both", () => {
    const s = run(start(), send(1), send(2), deliveredUpTo(2), confirm(2), confirm(1));
    expect(status(s, 1)).toBe("delivered");
    expect(status(s, 2)).toBe("delivered");
    expectNoDuplicates(s, 2);
    expect(list(s).map((m) => m.sequenceNum)).toEqual([1, 2]);
  });

  it("concurrent sends: the acknowledgement must not leak onto a message sent after it", () => {
    // Message 3 is sent after message 2 was acknowledged; the old acknowledgement must not apply to it.
    const s = run(start(), send(1), send(2), deliveredUpTo(2), confirm(1), confirm(2), send(3), confirm(3));
    expect(status(s, 1)).toBe("delivered");
    expect(status(s, 2)).toBe("delivered");
    expect(status(s, 3)).toBe("sent");
  });

  it("concurrent sends: read of the first only, responses in reverse order", () => {
    const s = run(start(), send(1), send(2), read(1), confirm(2), confirm(1));
    expect(status(s, 1)).toBe("read");
    expect(status(s, 2)).toBe("sent");
  });

  it("reconnect during the race: catch-up delivers the message first, the HTTP response arrives last", () => {
    const s = run(
      start(),
      send(1),
      // Catch-up after reconnect returns the stored message, already delivered and read.
      {
        type: "CATCHUP_MESSAGES_SUCCESS",
        conversationId: CONV,
        messages: [serverMsg(1, { deliveredAt: "2026-11-25T10:00:30Z", readAt: "2026-11-25T10:01:00Z" })],
      },
      confirm(1),
    );
    expect(status(s, 1)).toBe("read");
    expectNoDuplicates(s, 1);
  });

  it("reconnect during the race: the acknowledgement was missed while offline and only the response arrives", () => {
    // The socket dropped before the acknowledgement; the HTTP response says "sent". The stored state
    // is repaired by the next catch-up, which must upgrade it without duplicating.
    let s = run(start(), send(1), confirm(1));
    expect(status(s, 1)).toBe("sent");
    s = run(s, {
      type: "CATCHUP_MESSAGES_SUCCESS",
      conversationId: CONV,
      messages: [serverMsg(1, { deliveredAt: "2026-11-25T10:00:30Z" })],
    });
    expect(status(s, 1)).toBe("delivered");
    expectNoDuplicates(s, 1);
  });

  it("an acknowledgement for another conversation or a stranger's sequence never marks a pending message", () => {
    const other = "99999999-9999-4999-8999-999999999999";
    const s = run(
      start(),
      send(1),
      { type: "REALTIME_MESSAGE_DELIVERED", payload: { conversationId: other, messageId: idFor(1), sequenceNum: 1, userId: BOB } },
      confirm(1),
    );
    expect(status(s, 1)).toBe("sent");
  });
});
