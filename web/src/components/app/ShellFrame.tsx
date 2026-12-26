"use client";

import { usePathname } from "next/navigation";
import type { ReactNode } from "react";

/**
 * Layout for the signed-in app: the main navigation, the chat list and the main
 * area, each the full height of the screen. On small screens one of the last two
 * shows at a time: the list on /app, the page everywhere else.
 */
export function ShellFrame({ nav, sidebar, children }: { nav: ReactNode; sidebar: ReactNode; children: ReactNode }) {
  const home = usePathname() === "/app";

  return (
    <div className={home ? "shell shell--home" : "shell"}>
      <div className="shell__body">
        {nav}
        <aside className="shell__sidebar" aria-label="Conversations">
          {sidebar}
        </aside>
        <div className="shell__main">{children}</div>
      </div>
    </div>
  );
}
