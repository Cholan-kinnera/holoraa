import { describe, expect, it } from "vitest";

import { planKeys } from "./client";
import type { LocalEncKey } from "./envelope";

const DAY = 24 * 60 * 60 * 1000;
const key = (id: number, ageDays: number, now: number) =>
  ({ id, createdAt: now - ageDays * DAY }) as unknown as LocalEncKey;

describe("planKeys", () => {
  const now = Date.UTC(2026, 11, 25);

  it("rotates a week-old key and keeps it for decrypting", () => {
    const plan = planKeys([key(1, 8, now)], now);
    expect(plan.rotate).toBe(true);
    expect(plan.keep.map((k) => k.id)).toEqual([1]);
  });

  it("keeps a fresh key without rotating", () => {
    expect(planKeys([key(3, 2, now), key(2, 9, now)], now)).toMatchObject({ rotate: false });
  });

  it("deletes old keys after 30 days but never the newest", () => {
    const plan = planKeys([key(5, 40, now), key(4, 47, now), key(3, 20, now)], now);
    expect(plan.keep.map((k) => k.id)).toEqual([5, 3]);
    expect(plan.rotate).toBe(true);
  });

  it("creates a first key when there is none", () => {
    expect(planKeys([], now)).toEqual({ rotate: true, keep: [] });
  });
});
