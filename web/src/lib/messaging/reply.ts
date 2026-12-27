// A reply or reaction names its target inside the encrypted text, so the server
// never learns it. The target is its sender and client message ID, which the
// encryption authenticates; the server's own message ID could be swapped.
const MARK = "\u001e";
const REPLY = /^\u001ere:([0-9a-fA-F-]{36}:[0-9a-fA-F-]{36})\n([\s\S]*)$/;

export const targetKey = (m: { senderId: string; clientMessageId: string }) => `${m.senderId}:${m.clientMessageId}`;

export function encodeReply(replyTo: string | null, text: string): string {
  const clean = text.replaceAll(MARK, "");
  return replyTo ? `${MARK}re:${replyTo}\n${clean}` : clean;
}

/**
 * A photo or voice note. The bytes are stored encrypted under the message's
 * client ID; this, inside the encrypted message, holds the key that opens them.
 */
export type ChatFile =
  | { kind: "photo"; key: string; w: number; h: number }
  | { kind: "voice"; key: string; secs: number; mime: "audio/mp4" | "audio/webm" | "audio/ogg"; wave: string };

export function encodeFile(replyTo: string | null, file: ChatFile): string {
  return `${encodeReply(replyTo, "")}${MARK}file:${JSON.stringify(file)}`;
}

const whole = (n: unknown, max: number): n is number => Number.isInteger(n) && (n as number) >= 1 && (n as number) <= max;

/** The sender is another person's browser, so every field is checked. */
function decodeFile(json: string): ChatFile | null {
  try {
    const f = JSON.parse(json) as Record<string, unknown>;
    const { key, w, h, secs, mime, wave } = f;
    if (typeof key !== "string" || !/^[A-Za-z0-9_-]{43}$/.test(key)) return null;
    if (f.kind === "photo") return whole(w, 4096) && whole(h, 4096) ? { kind: "photo", key, w, h } : null;
    if (f.kind !== "voice" || !whole(secs, 600) || typeof wave !== "string" || !/^[0-9]{40}$/.test(wave)) return null;
    return mime === "audio/mp4" || mime === "audio/webm" || mime === "audio/ogg" ? { kind: "voice", key, secs, mime, wave } : null;
  } catch {
    return null;
  }
}

export const clock = (secs: number) => `${Math.floor(secs / 60)}:${String(Math.floor(secs % 60)).padStart(2, "0")}`;

const BROKEN = "This message couldn’t be shown.";

export function parseBody(body: string): { text: string; replyTo: string | null; file: ChatFile | null } {
  // A reaction passed off as a message.
  if (body.startsWith(`${MARK}rx:`)) return { text: BROKEN, replyTo: null, file: null };
  const match = REPLY.exec(body);
  const replyTo = match ? match[1]! : null;
  const text = match ? match[2]! : body;
  // Typed text never holds the mark, so nobody can type a file.
  if (!text.startsWith(`${MARK}file:`)) return { text, replyTo, file: null };
  const file = decodeFile(text.slice(6));
  if (!file) return { text: BROKEN, replyTo, file: null };
  return { text: file.kind === "photo" ? "📷 Photo" : `🎤 Voice note, ${clock(file.secs)}`, replyTo, file };
}

export const encodeReaction = (target: string, emoji: string) => `${MARK}rx:${target} ${emoji}`;

/** The emoji, only if this body is a reaction to `target`. */
export function decodeReaction(body: string, target: string): string | null {
  const prefix = `${MARK}rx:${target} `;
  return body.startsWith(prefix) ? body.slice(prefix.length) : null;
}
