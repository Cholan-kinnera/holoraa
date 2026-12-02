// Retry-After handling for the realtime ticket and reconnect flow (P0.3 slice F).
// The API sends whole delta-seconds, so that is the only format accepted here.

/** Longest wait a server hint can impose. The ticket window is a minute; anything past this is clamped. */
export const MAX_RETRY_AFTER_SECONDS = 120;

/** Hold-off after the server refuses a connection because the user is at the connection limit. */
export const CONNECTION_LIMIT_RETRY_SECONDS = 30;

/**
 * Turns a Retry-After header value into a safe number of seconds, or undefined when the caller
 * should fall back to its own backoff. Missing, empty, malformed, negative, fractional, dated or
 * absurdly long digit strings are ignored. Zero is floored to 1 so a hint can never mean "retry now".
 * Values above MAX_RETRY_AFTER_SECONDS are clamped.
 */
export function parseRetryAfterHeader(value: string | null | undefined): number | undefined {
  if (typeof value !== "string") return undefined;
  const trimmed = value.trim();
  if (!/^\d{1,9}$/.test(trimmed)) return undefined;
  return normalizeRetryAfterSeconds(Number(trimmed));
}

/** Same rules for a number that already crossed a boundary (e.g. a server action result). */
export function normalizeRetryAfterSeconds(value: unknown): number | undefined {
  if (typeof value !== "number" || !Number.isFinite(value) || value < 0) return undefined;
  return Math.min(Math.max(Math.floor(value), 1), MAX_RETRY_AFTER_SECONDS);
}

/**
 * Delay to wait for a Retry-After hint: the full hint plus random spread, so clients that were
 * all told the same number do not return in the same instant. Never shorter than the hint.
 */
export function calculateRetryAfterDelayMs(seconds: number, randomFn = Math.random): number {
  const baseMs = seconds * 1000;
  const spreadMs = Math.min(seconds * 250, 5000);
  return baseMs + Math.floor(randomFn() * (spreadMs + 1));
}
