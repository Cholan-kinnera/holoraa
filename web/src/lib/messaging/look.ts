import type { components } from "@/lib/api/schema";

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
