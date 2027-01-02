import { describe, expect, it } from "vitest";

import { scramble } from "./scramble";

describe("scramble", () => {
  it("starts as the first text and ends as the second, whatever their lengths", () => {
    for (const [from, to] of [["See you at nine", "x9Kq"], ["Hi", "x9KqPz_4-aa"], ["", "abc"], ["👋 hey", "abc"]] as const) {
      expect(scramble(from, to, 0)).toBe(from);
      expect(scramble(from, to, 1)).toBe(to);
    }
  });

  it("turns over in reading order and gives the same text for the same position", () => {
    const from = "a".repeat(40);
    const half = scramble(from, "Z".repeat(40), 0.5);
    expect(half).toMatch(/^Z+a+$/);
    expect(scramble(from, "Z".repeat(40), 0.5)).toBe(half);
  });
});
