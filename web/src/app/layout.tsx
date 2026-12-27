import "@fontsource-variable/bricolage-grotesque";
import "@fontsource-variable/figtree";
import type { Metadata, Viewport } from "next";
import { cookies } from "next/headers";
import type { ReactNode } from "react";

import { parseTheme, THEME_COLORS, THEME_COOKIE } from "@/lib/theme";

import "./globals.css";

export const metadata: Metadata = {
  title: { default: "Holoraa", template: "%s · Holoraa" },
  description: "Holoraa is one minimal social space to chat, hang out, and share. Private by default, with no ads.",
};

// The on-screen keyboard resizes the page, so the composer stays above it.
export async function generateViewport(): Promise<Viewport> {
  return { interactiveWidget: "resizes-content", themeColor: THEME_COLORS[await currentTheme()] };
}

const currentTheme = async () => parseTheme((await cookies()).get(THEME_COOKIE)?.value);

export default async function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="en" data-theme={await currentTheme()}>
      <body>{children}</body>
    </html>
  );
}
