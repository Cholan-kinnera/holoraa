import { describe, expect, it } from "vitest";

import {
  calculateRetryAfterDelayMs,
  CONNECTION_LIMIT_RETRY_SECONDS,
  MAX_RETRY_AFTER_SECONDS,
  normalizeRetryAfterSeconds,
  parseRetryAfterHeader,
} from "./retry-after";

describe("parseRetryAfterHeader", () => {
  it("accepts whole delta-seconds", () => {
    expect(parseRetryAfterHeader("1")).toBe(1);
    expect(parseRetryAfterHeader("37")).toBe(37);
    expect(parseRetryAfterHeader("  60 ")).toBe(60);
  });

  it("floors zero to one second so a hint never means retry now", () => {
    expect(parseRetryAfterHeader("0")).toBe(1);
    expect(parseRetryAfterHeader("000")).toBe(1);
  });

  it("clamps excessive values", () => {
    expect(parseRetryAfterHeader(String(MAX_RETRY_AFTER_SECONDS))).toBe(MAX_RETRY_AFTER_SECONDS);
    expect(parseRetryAfterHeader(String(MAX_RETRY_AFTER_SECONDS + 1))).toBe(MAX_RETRY_AFTER_SECONDS);
    expect(parseRetryAfterHeader("999999999")).toBe(MAX_RETRY_AFTER_SECONDS);
  });

  it.each([null, undefined, "", "   ", "abc", "-1", "+5", "1.5", "1e3", "0x10", "5 seconds", "Wed, 21 Oct 2026 07:28:00 GMT", "1234567890", "99999999999999999999"])(
    "ignores %j so the caller keeps its exponential backoff",
    (value) => {
      expect(parseRetryAfterHeader(value)).toBeUndefined();
    },
  );
});

describe("normalizeRetryAfterSeconds", () => {
  it("applies the same rules to numbers", () => {
    expect(normalizeRetryAfterSeconds(10)).toBe(10);
    expect(normalizeRetryAfterSeconds(10.9)).toBe(10);
    expect(normalizeRetryAfterSeconds(0)).toBe(1);
    expect(normalizeRetryAfterSeconds(0.4)).toBe(1);
    expect(normalizeRetryAfterSeconds(10_000)).toBe(MAX_RETRY_AFTER_SECONDS);
    expect(normalizeRetryAfterSeconds(Infinity)).toBeUndefined();
    expect(normalizeRetryAfterSeconds(NaN)).toBeUndefined();
    expect(normalizeRetryAfterSeconds(-3)).toBeUndefined();
    expect(normalizeRetryAfterSeconds("5")).toBeUndefined();
    expect(normalizeRetryAfterSeconds(undefined)).toBeUndefined();
  });
});

describe("calculateRetryAfterDelayMs", () => {
  it("is never shorter than the hint and spreads clients over a bounded window", () => {
    expect(calculateRetryAfterDelayMs(10, () => 0)).toBe(10_000);
    expect(calculateRetryAfterDelayMs(10, () => 0.999999)).toBeLessThanOrEqual(10_000 + 2_500);
    expect(calculateRetryAfterDelayMs(10, () => 0.999999)).toBeGreaterThan(10_000);
    // The spread stops growing past 5 s however long the hint is.
    expect(calculateRetryAfterDelayMs(MAX_RETRY_AFTER_SECONDS, () => 0.999999)).toBeLessThanOrEqual(
      MAX_RETRY_AFTER_SECONDS * 1000 + 5_000,
    );
  });

  it("gives different clients different delays for the same hint", () => {
    const delays = new Set([0.1, 0.4, 0.7, 0.95].map((r) => calculateRetryAfterDelayMs(30, () => r)));
    expect(delays.size).toBe(4);
  });

  it("uses a long hold-off for the connection limit", () => {
    expect(CONNECTION_LIMIT_RETRY_SECONDS).toBeGreaterThanOrEqual(30);
  });
});
