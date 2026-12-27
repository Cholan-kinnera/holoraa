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

/** "Ana changed the theme to Forest". */
export function noticeText(notice: ChatNotice, name: string): string {
  const choices: ReadonlyArray<{ id: string; label: string }> = notice.kind === "theme" ? CHAT_THEMES : CHAT_WALLPAPERS;
  const label = choices.find((c) => c.id === notice.value)?.label;
  return `${name} changed the ${notice.kind}${label ? ` to ${label}` : ""}`;
}
