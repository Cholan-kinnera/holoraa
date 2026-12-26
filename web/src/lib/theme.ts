/** Per-device colour theme, kept in a cookie so the server renders it with no flash. */
export const THEME_COOKIE = "holoraa_theme";

export const THEMES = ["midnight", "black", "light"] as const;
export type Theme = (typeof THEMES)[number];

/** The browser bar colour: the page background of each theme. */
export const THEME_COLORS: Record<Theme, string> = { midnight: "#0b0d17", black: "#000000", light: "#f5f6fb" };

/** Anything unknown is the default. */
export const parseTheme = (value: string | undefined): Theme => THEMES.find((theme) => theme === value) ?? "midnight";

export const themeCookie = (theme: Theme): string => `${THEME_COOKIE}=${theme}; Path=/; Max-Age=31536000; SameSite=Lax`;

/** Applies a choice at once and remembers it. Browser only. */
export function applyTheme(theme: Theme): void {
  document.cookie = themeCookie(theme);
  document.documentElement.dataset.theme = theme;
  document.querySelector('meta[name="theme-color"]')?.setAttribute("content", THEME_COLORS[theme]);
}
