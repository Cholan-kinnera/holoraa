"use client";

import { useState } from "react";

import { applyTheme, parseTheme, THEMES, type Theme } from "@/lib/theme";

const LABELS: Record<Theme, { label: string; note: string }> = {
  midnight: { label: "Midnight", note: "Deep navy. The default." },
  black: { label: "Black", note: "True black, easy on OLED screens." },
  light: { label: "Light", note: "Dark text on a light background." },
};

/** The theme for this device. The server renders the page with it already set. */
export function ThemePicker({ initial }: { initial: string | undefined }) {
  // <html> is current even when the server value comes from a cached navigation.
  const [theme, setTheme] = useState(() =>
    parseTheme(typeof document === "undefined" ? initial : document.documentElement.dataset.theme),
  );

  return (
    <fieldset className="theme-picker">
      <legend>Theme on this device</legend>
      {THEMES.map((t) => (
        <label key={t} className="chat-settings__row">
          <input
            type="radio"
            name="theme"
            value={t}
            checked={theme === t}
            onChange={() => {
              applyTheme(t);
              setTheme(t);
            }}
          />
          <span>
            <span className="person__name">{LABELS[t].label}</span>
            <span className="person__note">{LABELS[t].note}</span>
          </span>
        </label>
      ))}
    </fieldset>
  );
}
