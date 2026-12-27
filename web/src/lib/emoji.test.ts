import { describe, expect, it } from "vitest";

import { EMOJI_GROUPS, isEmoji } from "./emoji";

describe("isEmoji", () => {
  it("accepts every emoji on offer, once each", () => {
    const all = EMOJI_GROUPS.flatMap((g) => g.emoji);
    expect(all.filter((e) => !isEmoji(e))).toEqual([]);
    expect(new Set(all).size).toBe(all.length);
  });

  it("accepts joined emoji, flags and keycaps", () => {
    for (const e of ["👨‍👩‍👧‍👦", "🇮🇳", "👍🏽", "1️⃣"]) expect(isEmoji(e)).toBe(true);
  });

  it("refuses text, several emoji, and nothing", () => {
    for (const e of [null, "", "hi", "1", "👍👍", "👍 ok", "©text", "❤️\u0301", `❤${"\u093e".repeat(20)}`]) expect(isEmoji(e)).toBe(false);
  });
});
