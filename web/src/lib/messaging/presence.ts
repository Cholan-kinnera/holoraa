import { formatRelativeTime } from "@/lib/time";

import type { Presence } from "./useChatFeel";

/** "online", "last seen …", or null when there is nothing to say. */
export function presenceLabel(p: Presence | undefined, now = new Date()): string | null {
  if (p?.online) return "online";
  return p?.lastSeenAt ? `last seen ${formatRelativeTime(p.lastSeenAt, now)}` : null;
}
