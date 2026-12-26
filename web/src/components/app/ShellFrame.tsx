"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import type { ReactNode } from "react";

import { BrandMark } from "@/components/ui/Brand";

/**
 * Layout for the signed-in app: a header, the main navigation, the chat list,
 * and the main area. On small screens one of the last two shows at a time: the
 * list on /app, the page everywhere else.
 */
export function ShellFrame({
  nav,
  sidebar,
  account,
  children,
}: {
  nav: ReactNode;
  sidebar: ReactNode;
  account: ReactNode;
  children: ReactNode;
}) {
  const home = usePathname() === "/app";

  return (
    <div className={home ? "shell shell--home" : "shell"}>
      <header className="shell__header glass">
        {/* Inside the app the symbol alone carries the brand; the name is on the landing page. */}
        <Link href="/app" className="brand" aria-label="Holoraa home">
          <BrandMark size={32} />
        </Link>
        {account}
      </header>
      <div className="shell__body">
        {nav}
        <aside className="shell__sidebar glass" aria-label="Conversations">
          {sidebar}
        </aside>
        <div className="shell__main">{children}</div>
      </div>
    </div>
  );
}
