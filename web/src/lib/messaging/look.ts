import type { components } from "@/lib/api/schema";

type ChatNotice = components["schemas"]["ChatNotice"];

export type ChatTheme = components["schemas"]["ChatTheme"];
export type ChatWallpaper = components["schemas"]["ChatWallpaper"];

/** The choices, in the order shown. `satisfies` keeps them inside the contract. */
export const CHAT_THEMES = [
  { id: "default", label: "Holoraa" },
  { id: "ocean", label: "Ocean" },
  { id: "forest", label: "Forest" },
  { id: "sunset", label: "Sunset" },
  { id: "rose", label: "Rose" },
] as const satisfies ReadonlyArray<{ id: ChatTheme; label: string }>;

export const CHAT_WALLPAPERS = [
  { id: "default", label: "Dots" },
  { id: "plain", label: "Plain" },
  { id: "aurora", label: "Aurora" },
  { id: "dusk", label: "Dusk" },
  { id: "grid", label: "Grid" },
] as const satisfies ReadonlyArray<{ id: ChatWallpaper; label: string }>;

export const NICKNAME_MAX = 40;

type Named = Pick<components["schemas"]["Conversation"], "nickname" | "peer">;

/** A person's own name. Avatars take their letters and colour from it, so a nickname never changes them. */
export function ownName(peer: Named["peer"]): string {
  return peer.displayName?.trim() || peer.username || "New member"; // still setting up
}

/** What to call the other person in a chat: their nickname here, else their own name. */
export function chatName({ nickname, peer }: Named): string {
  return nickname || ownName(peer);
}

/** "Ana changed the theme to Forest". `peer` is the other person: as called here, and their own name. */
export function noticeText(notice: ChatNotice, mine: boolean, peer: { name: string; ownName: string }): string {
  const who = mine ? "You" : peer.name;
  if (notice.kind === "nickname") {
    const whose = mine ? `${peer.ownName}’s` : "your";
    return notice.value ? `${who} set ${whose} nickname to ${notice.value}` : `${who} removed ${whose} nickname`;
  }
  if (notice.kind === "call") {
    if (notice.value === "missed") return mine ? "No answer" : `Missed call from ${peer.name}`;
    if (notice.value === "declined") return mine ? "Call declined" : "You declined a call";
    if (notice.value === "failed") return "Call didn’t connect";
    const seconds = Number(notice.value) || 0;
    return seconds < 60 ? `Call, ${seconds} sec` : `Call, ${Math.floor(seconds / 60)} min`;
  }
  const choices: ReadonlyArray<{ id: string; label: string }> = notice.kind === "theme" ? CHAT_THEMES : CHAT_WALLPAPERS;
  const label = choices.find((c) => c.id === notice.value)?.label;
  return `${who} changed the ${notice.kind}${label ? ` to ${label}` : ""}`;
}
