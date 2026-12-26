import { describe, expect, it } from "vitest";

import type { Conversation } from "./flows";
import { chatList, initialMessagingState, lastMessageTick, messagingReducer, sortConversationsByRecent } from "./state";

const conv = (id: string, at: string, more: Partial<Conversation> = {}): Conversation => ({
  id,
  type: "direct",
  status: "accepted",
  initiatedBy: "me",
  lastMessageSequence: 5,
  lastMessage: { id: `m-${id}`, senderId: "me", clientMessageId: `c-${id}`, content: "x", createdAt: at },
  peer: { id: `p-${id}`, username: id, displayName: null, bio: null, avatarUrl: null },
  unreadCount: 0,
  updatedAt: at,
  createdAt: at,
  ...more,
});
const ids = (list: Conversation[]) => list.map((c) => c.id);

describe("chat list order and filter", () => {
  const old = conv("old", "2026-01-01T00:00:00Z");
  const recent = conv("recent", "2026-02-01T00:00:00Z", { unreadCount: 2 });

  it("sorts pinned chats first, and re-sorts when a chat is pinned or unpinned", () => {
    expect(ids(sortConversationsByRecent([old, recent]))).toEqual(["recent", "old"]);
    const state = { ...initialMessagingState, conversations: [recent, old] };
    const pinned = messagingReducer(state, { type: "PREFERENCES_UPDATED", conversationId: "old", pinned: true, muted: true });
    expect(ids(pinned.conversations)).toEqual(["old", "recent"]);
    expect(pinned.conversations[0]?.muted).toBe(true);
    const back = messagingReducer(pinned, { type: "PREFERENCES_UPDATED", conversationId: "old", pinned: false, muted: false });
    expect(ids(back.conversations)).toEqual(["recent", "old"]);
  });

  it("keeps only unread chats in the Unread filter, and never incoming requests", () => {
    const request = conv("request", "2026-03-01T00:00:00Z", { status: "pending", initiatedBy: "them", unreadCount: 1 });
    expect(ids(chatList([request, recent, old], "me"))).toEqual(["recent", "old"]);
    expect(ids(chatList([request, recent, old], "me", true))).toEqual(["recent"]);
  });

  it("shows ticks for my last message from the list and from live events", () => {
    const c = conv("a", "2026-01-01T00:00:00Z");
    c.lastMessage = { ...c.lastMessage!, sequenceNum: 5 };
    const stamped = (times: { deliveredAt?: string; readAt?: string }) => ({ ...c, lastMessage: { ...c.lastMessage!, ...times } });
    const at = "2026-01-01T00:00:01Z";
    expect(lastMessageTick(c, undefined, "me")).toBe("sent");
    expect(lastMessageTick(stamped({ deliveredAt: at }), undefined, "me")).toBe("delivered");
    expect(lastMessageTick(stamped({ deliveredAt: at, readAt: at }), undefined, "me")).toBe("read");
    // The counter stays high after a delete; the message still on show counts.
    expect(lastMessageTick({ ...c, lastMessageSequence: 9 }, { delivered: 5, read: 5 }, "me")).toBe("read");
    expect(lastMessageTick(c, { delivered: 5, read: 0 }, "me")).toBe("delivered");
    expect(lastMessageTick(c, { delivered: 0, read: 5 }, "me")).toBe("read");
    expect(lastMessageTick(c, undefined, "them")).toBeNull();
    expect(lastMessageTick({ ...c, lastMessage: { ...c.lastMessage!, id: "opt-1" } }, undefined, "me")).toBeNull();
  });
});
