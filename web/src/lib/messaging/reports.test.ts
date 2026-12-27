import { describe, expect, it } from "vitest";

import { encodeReply } from "./reply";
import { reportable } from "./reports";
import type { UiMessage } from "./state";
import { validateReport } from "./validation";

const BOB = "0190f0f0-0000-7000-8000-0000000000b0";
const uuid = (n: number) => `0190f0f0-0000-7000-8000-${String(n).padStart(12, "0")}`;
const msg = (n: number, over: Partial<UiMessage> = {}): UiMessage => ({
  id: uuid(n),
  conversationId: "c",
  senderId: BOB,
  clientMessageId: uuid(1000 + n),
  content: `text ${n}`,
  sequenceNum: n,
  createdAt: "2026-12-27T10:00:00Z",
  deliveryStatus: "sent",
  ...over,
});

describe("reportable", () => {
  it("offers only what the other person sent, newest first, without the reply marker", () => {
    const list = reportable(
      [msg(1), msg(2, { senderId: "me" }), msg(3, { isOptimistic: true }), msg(4, { content: encodeReply(`${BOB}:${uuid(1)}`, "hi") })],
      BOB,
    );
    expect(list.map((m) => m.text)).toEqual(["hi", "text 1"]);
  });

  it("keeps the message the report started from, however old", () => {
    const many = Array.from({ length: 40 }, (_, i) => msg(i + 1));
    expect(reportable(many, BOB)).toHaveLength(30);
    expect(reportable(many, BOB, uuid(2)).at(-1)?.text).toBe("text 2");
  });

  it("drops null characters, which the server refuses", () => {
    expect(reportable([msg(77, { content: "ba\0d" })], BOB)[0]?.text).toBe("bad");
  });

  it("leaves out what this browser can't read", () => {
    expect(reportable([msg(5, { content: "e2e1.sealed.text" })], BOB)).toEqual([]);
  });
});

describe("validateReport", () => {
  const ok = { reason: "spam", note: "", messages: [{ id: uuid(1), text: "hi" }] };
  it("accepts a normal report and refuses the rest", () => {
    expect(validateReport(ok)).toBeNull();
    expect(validateReport({ ...ok, reason: "dull" })).toContain("reason");
    expect(validateReport({ ...ok, note: "x".repeat(501) })).toContain("500");
    expect(validateReport({ ...ok, messages: Array(6).fill(ok.messages[0]) })).toContain("5");
    expect(validateReport({ ...ok, messages: [{ id: "1", text: "hi" }] })).toContain("can’t");
    expect(validateReport({ ...ok, messages: [{ id: uuid(1), text: "" }] })).toContain("can’t");
  });
});
