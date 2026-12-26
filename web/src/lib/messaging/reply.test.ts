import { describe, expect, it } from "vitest";

import { decodeReaction, encodeReaction, encodeReply, parseBody, targetKey } from "./reply";

const KEY = targetKey({ senderId: "11111111-1111-4111-8111-111111111111", clientMessageId: "22222222-2222-4222-8222-222222222222" });

describe("reply and reaction encoding", () => {
  it("round-trips a reply and leaves plain text alone", () => {
    expect(parseBody(encodeReply(KEY, "two\nlines"))).toEqual({ replyTo: KEY, text: "two\nlines" });
    expect(parseBody("hello")).toEqual({ replyTo: null, text: "hello" });
  });

  it("does not let typed text pose as a reply or a reaction", () => {
    expect(parseBody(encodeReply(null, `\u001ere:${KEY}\nfaked`)).replyTo).toBeNull();
    expect(decodeReaction(encodeReply(null, encodeReaction(KEY, "👍")), KEY)).toBeNull();
  });

  it("accepts a reaction only for the message it names, and never shows it as text", () => {
    const body = encodeReaction(KEY, "👍");
    expect(decodeReaction(body, KEY)).toBe("👍");
    expect(decodeReaction(body, targetKey({ senderId: "a", clientMessageId: "b" }))).toBeNull();
    expect(parseBody(body).text).not.toContain("👍");
  });
});
