import { formatDayLabel, isSameLocalDay } from "@/lib/time";

import type { ChatNotice } from "./flows";
import type { UiMessage } from "./state";

/** Messages from one sender closer together than this share a group. */
export const GROUP_GAP_MS = 5 * 60_000;

export type ThreadItem =
  | { kind: "day"; key: string; label: string }
  | { kind: "notice"; key: string; notice: ChatNotice }
  | { kind: "group"; key: string; senderId: string; mine: boolean; messages: UiMessage[] };

/**
 * Splits an ascending message list into day separators and sender groups.
 * A group ends when the sender changes, the local day changes, or the gap
 * between two messages exceeds GROUP_GAP_MS. Notices (oldest first) take their
 * place by time and end a group too.
 */
export function buildThread(
  messages: UiMessage[],
  currentUserId: string | null,
  now: Date = new Date(),
  locale?: string,
  notices: ChatNotice[] = [],
): ThreadItem[] {
  const items: ThreadItem[] = [];
  let group: Extract<ThreadItem, { kind: "group" }> | null = null;
  let prev: { createdAt: string } | null = null;
  let next = 0;

  const startDay = (id: string, createdAt: string) => {
    if (prev && isSameLocalDay(prev.createdAt, createdAt)) return false;
    items.push({ kind: "day", key: `day-${id}`, label: formatDayLabel(createdAt, now, locale) });
    return true;
  };
  const noticesUntil = (time: number) => {
    for (; next < notices.length && Date.parse(notices[next]!.createdAt) < time; next++) {
      const notice = notices[next]!;
      startDay(notice.id, notice.createdAt);
      items.push({ kind: "notice", key: `notice-${notice.id}`, notice });
      group = null;
      prev = notice;
    }
  };

  for (const msg of messages) {
    noticesUntil(Date.parse(msg.createdAt));
    const newDay = startDay(msg.id, msg.createdAt);

    const gap = prev ? Date.parse(msg.createdAt) - Date.parse(prev.createdAt) : Infinity;
    if (!group || newDay || group.senderId !== msg.senderId || gap > GROUP_GAP_MS) {
      group = {
        kind: "group",
        // Keyed by the first message's client id, which stays stable when an
        // optimistic message is confirmed and its id changes.
        key: `group-${msg.clientMessageId}`,
        senderId: msg.senderId,
        mine: msg.senderId === currentUserId,
        messages: [],
      };
      items.push(group);
    }
    group.messages.push(msg);
    prev = msg;
  }
  noticesUntil(Infinity);

  return items;
}

/** Splits messages into local days, keeping their order (Our Holorie lists newest first). */
export function groupByDay<T extends { id: string; createdAt: string }>(
  messages: T[],
  now: Date = new Date(),
  locale?: string,
): { key: string; label: string; messages: T[] }[] {
  const days: { key: string; label: string; messages: T[] }[] = [];
  for (const msg of messages) {
    const day = days[days.length - 1];
    if (day && isSameLocalDay(day.messages[0]!.createdAt, msg.createdAt)) day.messages.push(msg);
    else days.push({ key: msg.id, label: formatDayLabel(msg.createdAt, now, locale), messages: [msg] });
  }
  return days;
}
