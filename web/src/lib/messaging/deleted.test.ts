import { describe, expect, it } from "vitest";

import { initialMessagingState, messagingReducer } from "./state";

describe("a deleted message", () => {
  it("does not come back with a late response", () => {
    const message = {
      id: "m1",
      conversationId: "c",
      senderId: "u",
      clientMessageId: "k",
      content: "x",
      sequenceNum: 1,
      createdAt: "2026-01-01T00:00:00Z",
    };
    const deleted = messagingReducer(initialMessagingState, {
      type: "MESSAGE_DELETED",
      payload: { conversationId: "c", messageId: "m1", sequenceNum: 1 },
    });
    const late = messagingReducer(deleted, { type: "MESSAGES_SUCCESS", conversationId: "c", messages: [message], hasMoreOlder: false });
    expect(late.messages.c).toEqual([]);
  });
});
