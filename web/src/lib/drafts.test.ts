// @vitest-environment jsdom
import { beforeEach, describe, expect, it } from "vitest";

import { clearDrafts, draftKey, readDraft, writeDraft } from "./drafts";

describe("drafts", () => {
  beforeEach(() => localStorage.clear());

  it("keeps text per user and chat, and drops blank text", () => {
    writeDraft(draftKey("u1", "a"), "hello");
    expect(readDraft(draftKey("u1", "a"))).toBe("hello");
    expect(readDraft(draftKey("u1", "b"))).toBe("");
    expect(readDraft(draftKey("u2", "a"))).toBe("");
    writeDraft(draftKey("u1", "a"), "  \n");
    expect(localStorage.length).toBe(0);
  });

  it("clears one user's drafts only", () => {
    writeDraft(draftKey("u1", "a"), "one");
    writeDraft(draftKey("u1", "b"), "two");
    writeDraft(draftKey("u2", "a"), "theirs");
    localStorage.setItem("holoraa.sounds", "off");
    clearDrafts("u1");
    expect(readDraft(draftKey("u1", "a")) + readDraft(draftKey("u1", "b"))).toBe("");
    expect(readDraft(draftKey("u2", "a"))).toBe("theirs");
    expect(localStorage.getItem("holoraa.sounds")).toBe("off");
  });
});
