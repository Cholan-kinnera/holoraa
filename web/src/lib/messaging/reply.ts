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

export function parseBody(body: string): { text: string; replyTo: string | null } {
  // A reaction passed off as a message.
  if (body.startsWith(`${MARK}rx:`)) return { text: "This message couldn’t be shown.", replyTo: null };
  const match = REPLY.exec(body);
  return match ? { replyTo: match[1]!, text: match[2]! } : { replyTo: null, text: body };
}

export const encodeReaction = (target: string, emoji: string) => `${MARK}rx:${target} ${emoji}`;

/** The emoji, only if this body is a reaction to `target`. */
export function decodeReaction(body: string, target: string): string | null {
  const prefix = `${MARK}rx:${target} `;
  return body.startsWith(prefix) ? body.slice(prefix.length) : null;
}
