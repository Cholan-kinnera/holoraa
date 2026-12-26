import { formatRelativeTime } from "@/lib/time";

import type { Presence } from "./useChatFeel";

/** "online", "away", "last seen …", or null when there is nothing to say. */
export function presenceLabel(p: Presence | undefined, now = new Date()): string | null {
  if (p?.online) return "online";
  if (p?.away) return "away";
  if (!p?.lastSeenAt) return null;
  const ago = formatRelativeTime(p.lastSeenAt, now);
  return ago === "now" ? "last seen just now" : `last seen ${ago}`;
}
