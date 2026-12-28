/**
 * Input validation for messaging operations.
 * Validates shapes on the client and BFF before hitting the backend.
 * The Go API performs authoritative checks on all fields.
 */

const UUID_SHAPE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const PROHIBITED_CONTROL = /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/;

/** Validates that a string is a standard UUID format. */
export function validateUuid(val: string, fieldName = "ID"): string | null {
  const trimmed = val.trim();
  if (!trimmed || !UUID_SHAPE.test(trimmed)) {
    return `Invalid ${fieldName}: must be a valid UUID.`;
  }
  return null;
}

/**
 * Validates message text.
 * Must be 1 to 4,000 characters (trimmed) without prohibited control codes.
 */
export function validateMessageContent(raw: string): string | null {
  const trimmed = raw.trim();
  if (trimmed.length < 1) {
    return "Message cannot be empty.";
  }
  if (trimmed.length > 4000) {
    return "Message must be 4,000 characters or fewer.";
  }
  if (PROHIBITED_CONTROL.test(trimmed)) {
    return "Message contains invalid control characters.";
  }
  return null;
}

/**
 * Validates pagination limit if provided.
 * Must be an integer between 1 and 100.
 */
export function validatePaginationLimit(limit?: number): string | null {
  if (limit === undefined) {
    return null;
  }
  if (!Number.isInteger(limit) || limit < 1 || limit > 100) {
    return "Limit must be an integer between 1 and 100.";
  }
  return null;
}

/**
 * Validates a message sequence watermark.
 * Must be a positive safe integer (>= 1).
 */
export function validateSequenceNum(val: unknown, fieldName = "sequenceNum"): string | null {
  if (typeof val !== "number" || !Number.isSafeInteger(val) || val < 1) {
    return `Invalid ${fieldName}: must be a positive integer.`;
  }
  return null;
}

/** Shape of an end-to-end encrypted envelope (ADR 0011). The server checks the same. */
export function validateEnvelope(raw: string): string | null {
  if (raw.length > 65536 || !/^e2e1\.[A-Za-z0-9_.-]+$/.test(raw)) {
    return "This message could not be encrypted.";
  }
  return null;
}

/** A push service URL issued by the browser (contract: PushSubscriptionRequest). */
export function validatePushEndpoint(value: unknown): string | null {
  if (typeof value !== "string" || value.length > 1024 || !value.startsWith("https://") || !URL.canParse(value)) {
    return "Invalid push subscription.";
  }
  return null;
}

const REPORT_REASONS = ["harassment", "spam", "sexual", "violence", "underage", "impersonation", "other"];

/** A report as the browser sent it. The server checks the same, and that the messages are real. */
export function validateReport(r: { reason: string; note: string; messages: { id: string; text: string }[] }): string | null {
  if (!r || !REPORT_REASONS.includes(r.reason)) return "Choose a reason.";
  if (typeof r.note !== "string" || [...r.note].length > 500) return "Keep the note under 500 characters.";
  if (!Array.isArray(r.messages) || r.messages.length > 5) return "Choose up to 5 messages.";
  const bad = r.messages.some(
    (m) => typeof m?.id !== "string" || validateUuid(m.id) !== null || typeof m.text !== "string" || !m.text || m.text.length > 4000,
  );
  return bad ? "One of the messages can’t be reported." : null;
}
