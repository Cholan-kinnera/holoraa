// @vitest-environment jsdom
// P0.3 Slice C behaviour of MessagingProvider: offline message catch-up on reconnect.
import { act, StrictMode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { User } from "@/lib/auth/flows";
import type { Conversation, Message } from "./flows";
import { MessagingProvider, useMessaging, type MessagingContextValue } from "./MessagingProvider";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const actions = vi.hoisted(() => ({
  getConversationsAction: vi.fn(),
  getMessagesAction: vi.fn(),
  markConversationDeliveredAction: vi.fn(),
  markConversationReadAction: vi.fn(),
  markMessageDeliveredAction: vi.fn(),
}));

vi.mock("@/app/app/messages/actions", () => ({
  ...actions,
  sendMessageAction: vi.fn(),
  acceptMessageRequestAction: vi.fn(),
  declineMessageRequestAction: vi.fn(),
  issueRealtimeTicketAction: vi.fn(),
}));

class FakeSocket {
  static all: FakeSocket[] = [];
  readyState: number = WebSocket.CONNECTING;
  onopen: ((e: Event) => void) | null = null;
  onclose: ((e: CloseEvent) => void) | null = null;
  onerror: ((e: Event) => void) | null = null;
  onmessage: ((e: MessageEvent) => void) | null = null;
  constructor() {
    FakeSocket.all.push(this);
  }
  send() {}
  close(code = 1000, reason = "") {
    this.readyState = WebSocket.CLOSED;
    this.onclose?.(new CloseEvent("close", { code, reason }));
  }
  open() {
    this.readyState = WebSocket.OPEN;
    this.onopen?.(new Event("open"));
  }
  emit(type: string, payload: object) {
    const envelope = {
      v: 1,
      id: crypto.randomUUID(),
      type,
      timestamp: new Date().toISOString(),
      payload,
    };
    this.onmessage?.(new MessageEvent("message", { data: JSON.stringify(envelope) }));
  }
}

const ME: User = {
  id: "11111111-1111-4111-8111-111111111111",
  email: "alice@example.com",
  username: "alice",
  displayName: "Alice",
  bio: null,
  avatarUrl: null,
  profileComplete: true,
};
const BOB = "22222222-2222-4222-8222-222222222222";
const CONV = "33333333-3333-4333-8333-333333333333";

function msg(seq: number, senderId = BOB): Message {
  return {
    id: `00000000-0000-4000-8000-${String(seq).padStart(12, "0")}`,
    conversationId: CONV,
    senderId,
    clientMessageId: `10000000-0000-4000-8000-${String(seq).padStart(12, "0")}`,
    content: `msg-${seq}`,
    sequenceNum: seq,
    createdAt: `2026-11-25T10:${String(seq).padStart(2, "0")}:00Z`,
  };
}

const conv: Conversation = {
  id: CONV,
  type: "direct",
  status: "accepted",
  initiatedBy: ME.id,
  lastMessageSequence: 2,
  peer: { id: BOB, username: "bob", displayName: "Bob", bio: null, avatarUrl: null },
  unreadCount: 0,
  updatedAt: "2026-11-25T10:02:00Z",
  createdAt: "2026-11-20T08:00:00Z",
  lastMessage: {
    id: msg(2).id,
    senderId: BOB,
    clientMessageId: msg(2).clientMessageId,
    content: "msg-2",
    createdAt: "2026-11-25T10:02:00Z",
  },
};

const flush = () =>
  act(async () => {
    await new Promise((r) => setTimeout(r, 0));
  });

describe("MessagingProvider offline catch-up (P0.3 Slice C)", () => {
  let container: HTMLDivElement;
  let root: Root;
  let ctx: MessagingContextValue;

  function Probe() {
    ctx = useMessaging();
    return null;
  }

  beforeEach(() => {
    FakeSocket.all = [];
    actions.getConversationsAction.mockReset().mockResolvedValue({ ok: true, conversations: [conv] });
    actions.getMessagesAction.mockReset();
    actions.markConversationDeliveredAction.mockReset().mockResolvedValue({ ok: true });
    actions.markConversationReadAction.mockReset().mockResolvedValue({ ok: true });
    actions.markMessageDeliveredAction.mockReset().mockResolvedValue({ ok: true });
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
  });

  afterEach(() => {
    act(() => root.unmount());
    container.remove();
  });

  async function mountWithHistory(initialMsgs: Message[], hasMoreOlder = true) {
    await act(async () => {
      root.render(
        <StrictMode>
          <MessagingProvider
            user={ME}
            initialConversations={[conv]}
            socketOptions={{
              issueTicket: async () => ({ ok: true, ticket: "t" }),
              webSocketFactory: () => new FakeSocket() as unknown as WebSocket,
              autoAcknowledgeDelivery: false,
              baseReconnectDelayMs: 1,
              maxReconnectDelayMs: 1,
            }}
          >
            <Probe />
          </MessagingProvider>
        </StrictMode>,
      );
    });
    await flush();
    const socket = FakeSocket.all[FakeSocket.all.length - 1];
    if (!socket) throw new Error("socket not created");
    await act(async () => socket.open());
    await act(async () => {
      ctx.selectConversation(CONV);
      ctx.hydrateConversationMessages(
        CONV,
        initialMsgs,
        hasMoreOlder,
        initialMsgs[initialMsgs.length - 1]?.id,
      );
    });
    await flush();
    return socket;
  }

  async function reconnect(socket: FakeSocket): Promise<FakeSocket> {
    const beforeCount = FakeSocket.all.length;
    await act(async () => socket.close(1006, "network"));
    await act(async () => {
      await new Promise((r) => setTimeout(r, 20));
    });
    const next = FakeSocket.all[beforeCount];
    if (!next) throw new Error("reconnect socket not created");
    await act(async () => next.open());
    await flush();
    return next;
  }

  it("catches up missed messages across multiple pages on reconnect without read/delivered side effects", async () => {
    const socket = await mountWithHistory([msg(2), msg(1)], true);

    actions.getMessagesAction
      .mockResolvedValueOnce({ ok: true, messages: [msg(3), msg(4)], hasMore: true })
      .mockResolvedValueOnce({ ok: true, messages: [msg(5)], hasMore: false });

    await reconnect(socket);

    expect(actions.getMessagesAction).toHaveBeenNthCalledWith(1, CONV, {
      after: msg(2).id,
      limit: 100,
    });
    expect(actions.getMessagesAction).toHaveBeenNthCalledWith(2, CONV, {
      after: msg(4).id,
      limit: 100,
    });

    expect(ctx.messages[CONV]?.map((m) => m.sequenceNum)).toEqual([1, 2, 3, 4, 5]);
    expect(ctx.pagination[CONV]?.oldestCursor).toBe(msg(1).id);
    expect(ctx.pagination[CONV]?.hasMoreOlder).toBe(true);
    expect(ctx.pagination[CONV]?.newestCursor).toBe(msg(5).id);
    // Catch-up fetches must not fabricate delivery or read notifications.
    expect(actions.markConversationReadAction).not.toHaveBeenCalled();
    expect(actions.markMessageDeliveredAction).not.toHaveBeenCalled();
  });

  it("handles zero missed messages and idempotent repeated reconnects cleanly", async () => {
    const socket1 = await mountWithHistory([msg(2), msg(1)], false);

    actions.getMessagesAction.mockResolvedValue({ ok: true, messages: [], hasMore: false });
    const socket2 = await reconnect(socket1);

    expect(actions.getMessagesAction).toHaveBeenCalledWith(CONV, {
      after: msg(2).id,
      limit: 100,
    });
    expect(ctx.messages[CONV]?.map((m) => m.sequenceNum)).toEqual([1, 2]);

    // Second reconnect sees msg(3), third sees empty -> still exactly [1, 2, 3].
    actions.getMessagesAction
      .mockResolvedValueOnce({ ok: true, messages: [msg(3)], hasMore: false })
      .mockResolvedValueOnce({ ok: true, messages: [], hasMore: false });
    const socket3 = await reconnect(socket2);
    await reconnect(socket3);

    expect(ctx.messages[CONV]?.map((m) => m.sequenceNum)).toEqual([1, 2, 3]);
    expect(ctx.pagination[CONV]?.newestCursor).toBe(msg(3).id);
  });

  it("deduplicates and fills gaps when an out-of-order live WS message arrives around reconnect", async () => {
    const socket1 = await mountWithHistory([msg(2), msg(1)], false);

    // WS arrives with seq 5 before catch-up completes for seq 3 & seq 4.
    let resolveCatchup: (val: { ok: true; messages: Message[]; hasMore: boolean }) => void;
    actions.getMessagesAction.mockImplementationOnce(
      () =>
        new Promise((r) => {
          resolveCatchup = r;
        }),
    );

    const socket2 = await reconnect(socket1);
    await act(async () => {
      socket2.emit("message.created", {
        messageId: msg(5).id,
        conversationId: CONV,
        senderId: BOB,
        clientMessageId: msg(5).clientMessageId,
        content: msg(5).content,
        sequenceNum: 5,
        createdAt: msg(5).createdAt,
      });
    });

    // Authoritative catch-up resolves with [3, 4, 5].
    await act(async () => {
      resolveCatchup({ ok: true, messages: [msg(3), msg(4), msg(5)], hasMore: false });
    });
    await flush();

    expect(ctx.messages[CONV]?.map((m) => m.sequenceNum)).toEqual([1, 2, 3, 4, 5]);
    expect(ctx.pagination[CONV]?.newestCursor).toBe(msg(5).id);
  });

  it("anchors newestCursor before a WS gap before reconnect so missed messages are still fetched", async () => {
    const socket1 = await mountWithHistory([msg(2), msg(1)], false);

    // Out-of-order seq 5 arrives over WS before drop.
    await act(async () => {
      socket1.emit("message.created", {
        messageId: msg(5).id,
        conversationId: CONV,
        senderId: BOB,
        clientMessageId: msg(5).clientMessageId,
        content: msg(5).content,
        sequenceNum: 5,
        createdAt: msg(5).createdAt,
      });
    });

    actions.getMessagesAction.mockResolvedValueOnce({
      ok: true,
      messages: [msg(3), msg(4), msg(5)],
      hasMore: false,
    });
    await reconnect(socket1);

    // Must ask after seq 2, NOT seq 5!
    expect(actions.getMessagesAction).toHaveBeenCalledWith(CONV, {
      after: msg(2).id,
      limit: 100,
    });
    expect(ctx.messages[CONV]?.map((m) => m.sequenceNum)).toEqual([1, 2, 3, 4, 5]);
  });

  it("falls back once on 400 invalidCursor, but stops without fallback on 403/401", async () => {
    const socket1 = await mountWithHistory([msg(2), msg(1)], true);

    actions.getMessagesAction
      .mockResolvedValueOnce({ ok: false, message: "Invalid cursor.", invalidCursor: true })
      .mockResolvedValueOnce({ ok: true, messages: [msg(4), msg(3)], hasMore: true });

    const socket2 = await reconnect(socket1);
    expect(actions.getMessagesAction).toHaveBeenNthCalledWith(1, CONV, {
      after: msg(2).id,
      limit: 100,
    });
    expect(actions.getMessagesAction).toHaveBeenNthCalledWith(2, CONV, { limit: 50 });
    expect(ctx.messages[CONV]?.map((m) => m.sequenceNum)).toEqual([1, 2, 3, 4]);
    expect(ctx.pagination[CONV]?.newestCursor).toBe(msg(4).id);

    // 403 Forbidden must NOT trigger fallback to ?limit=50.
    actions.getMessagesAction.mockReset();
    actions.getMessagesAction.mockResolvedValueOnce({ ok: false, message: "Forbidden" });
    await reconnect(socket2);
    expect(actions.getMessagesAction).toHaveBeenCalledTimes(1);
    expect(actions.getMessagesAction).toHaveBeenCalledWith(CONV, {
      after: msg(4).id,
      limit: 100,
    });
  });

  it("coalesces reconnect storms to one in-flight pass and one trailing pass", async () => {
    const socket1 = await mountWithHistory([msg(2), msg(1)], false);

    let resolveFirst!: (v: { ok: true; messages: Message[]; hasMore: boolean }) => void;
    actions.getMessagesAction
      .mockImplementationOnce(
        () =>
          new Promise((r) => {
            resolveFirst = r;
          }),
      )
      .mockResolvedValueOnce({ ok: true, messages: [msg(4)], hasMore: false });

    // Reconnect #1 starts page fetch #1 and holds in flight.
    const socket2 = await reconnect(socket1);
    expect(actions.getMessagesAction).toHaveBeenCalledTimes(1);

    // Two more rapid drops/reconnects while first fetch is still pending.
    const socket3 = await reconnect(socket2);
    await reconnect(socket3);
    expect(actions.getMessagesAction).toHaveBeenCalledTimes(1);

    await act(async () => {
      resolveFirst({ ok: true, messages: [msg(3)], hasMore: false });
    });
    await flush();

    // Only one queued trailing pass ran after the first settled (total 2 calls, not 3).
    expect(actions.getMessagesAction).toHaveBeenCalledTimes(2);
    expect(actions.getMessagesAction).toHaveBeenNthCalledWith(2, CONV, {
      after: msg(3).id,
      limit: 100,
    });
    expect(ctx.messages[CONV]?.map((m) => m.sequenceNum)).toEqual([1, 2, 3, 4]);
  });

  it("recovers missed messages when initial connect was interrupted before first CONNECTED", async () => {
    let ticketCalls = 0;
    await act(async () => {
      root.render(
        <MessagingProvider
          user={ME}
          initialConversations={[conv]}
          socketOptions={{
            issueTicket: async () => {
              ticketCalls += 1;
              if (ticketCalls === 1) {
                return { ok: false, message: "offline" };
              }
              return { ok: true, ticket: "t" };
            },
            webSocketFactory: () => new FakeSocket() as unknown as WebSocket,
            autoAcknowledgeDelivery: false,
            baseReconnectDelayMs: 5,
            maxReconnectDelayMs: 5,
          }}
        >
          <Probe />
        </MessagingProvider>,
      );
    });
    await flush();
    // Hydrate while still RECONNECTING before first CONNECTED.
    await act(async () => {
      ctx.selectConversation(CONV);
      ctx.hydrateConversationMessages(CONV, [msg(2), msg(1)], false, msg(1).id);
    });

    actions.getMessagesAction.mockResolvedValueOnce({
      ok: true,
      messages: [msg(3)],
      hasMore: false,
    });

    await act(async () => {
      await new Promise((r) => setTimeout(r, 25));
    });
    const socket = FakeSocket.all[0];
    expect(socket).toBeDefined();
    await act(async () => socket?.open());
    await flush();

    expect(actions.getMessagesAction).toHaveBeenCalledWith(CONV, {
      after: msg(2).id,
      limit: 100,
    });
    expect(ctx.messages[CONV]?.map((m) => m.sequenceNum)).toEqual([1, 2, 3]);
  });

  it("fetches latest window on reconnect when the conversation initially had no cursor", async () => {
    const socket = await mountWithHistory([], false);

    actions.getMessagesAction.mockResolvedValueOnce({
      ok: true,
      messages: [msg(2), msg(1)],
      hasMore: false,
    });
    await reconnect(socket);

    expect(actions.getMessagesAction).toHaveBeenCalledWith(CONV, { limit: 50 });
    expect(ctx.messages[CONV]?.map((m) => m.sequenceNum)).toEqual([1, 2]);
    expect(ctx.pagination[CONV]?.newestCursor).toBe(msg(2).id);
  });

  it("acknowledges caught-up incoming messages up to sequence watermark without triggering read receipts", async () => {
    // Seed deliveredAt on initial history so mount doesn't acknowledge initialMsgs.
    const deliveredMsg = (seq: number, senderId = BOB): Message => ({
      ...msg(seq, senderId),
      deliveredAt: "2026-11-25T10:00:05Z",
    });
    const socket = await mountWithHistory([deliveredMsg(2), deliveredMsg(1)], false);
    actions.markConversationDeliveredAction.mockClear();

    // Catch-up returns incoming seq 3 & seq 4 plus Alice's own seq 5.
    actions.getMessagesAction.mockResolvedValueOnce({
      ok: true,
      messages: [msg(3, BOB), msg(4, BOB), msg(5, ME.id)],
      hasMore: false,
    });

    const socket2 = await reconnect(socket);

    // Explicitly acknowledges only the highest incoming message (seq 4), not seq 5 (ours), and never marks read.
    expect(actions.markConversationDeliveredAction).toHaveBeenCalledTimes(1);
    expect(actions.markConversationDeliveredAction).toHaveBeenCalledWith(CONV, 4);
    expect(actions.markConversationReadAction).not.toHaveBeenCalled();

    // Repeated reconnect with already-delivered incoming messages is idempotent.
    actions.getMessagesAction.mockResolvedValueOnce({
      ok: true,
      messages: [deliveredMsg(4, BOB)],
      hasMore: false,
    });
    await reconnect(socket2);
    expect(actions.markConversationDeliveredAction).toHaveBeenCalledTimes(1);
  });

  it("acknowledges undelivered incoming messages loaded via HTTP loadConversationMessages", async () => {
    const socket = await mountWithHistory([], false);
    void socket;
    actions.markConversationDeliveredAction.mockClear();

    actions.getMessagesAction.mockResolvedValueOnce({
      ok: true,
      messages: [msg(3, ME.id), msg(2, BOB), msg(1, BOB)],
      hasMore: false,
    });
    await act(async () => {
      await ctx.loadConversationMessages(CONV);
    });
    await flush();

    expect(actions.markConversationDeliveredAction).toHaveBeenCalledTimes(1);
    expect(actions.markConversationDeliveredAction).toHaveBeenCalledWith(CONV, 2);
    expect(actions.markConversationReadAction).not.toHaveBeenCalled();
  });
});

