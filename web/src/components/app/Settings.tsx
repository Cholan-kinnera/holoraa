"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import type { ReactNode } from "react";

const GROUPS = [
  {
    title: "Your account",
    items: [
      { href: "/app/settings/account", label: "Edit profile" },
      { href: "/app/settings/password", label: "Password" },
    ],
  },
  { title: "Who can see you", items: [{ href: "/app/settings/privacy", label: "Privacy and blocked people" }] },
  {
    title: "How the app behaves",
    items: [
      { href: "/app/settings/notifications", label: "Notifications and sounds" },
      { href: "/app/settings/appearance", label: "Appearance" },
    ],
  },
] as const;

/** The grouped list of settings. `children` are the actions that need no page of their own. */
export function SettingsList({ children }: { children: ReactNode }) {
  const pathname = usePathname();
  // /app/settings itself shows the account section beside the list on wide screens.
  const current = pathname === "/app/settings" ? "/app/settings/account" : pathname;

  return (
    <nav className="settings__list" aria-label="Settings">
      <h1 className="settings__title">Settings</h1>
      {GROUPS.map((group) => (
        <div key={group.title}>
          <h2 className="settings__group">{group.title}</h2>
          <ul>
            {group.items.map((item) => (
              <li key={item.href}>
                <Link href={item.href} className="settings__item" aria-current={current === item.href ? "page" : undefined}>
                  {item.label}
                </Link>
              </li>
            ))}
          </ul>
        </div>
      ))}
      {children}
    </nav>
  );
}

/** Back to the list; only shown where the list is not beside the section. */
export function SettingsBack() {
  return usePathname() === "/app/settings" ? null : (
    <Link href="/app/settings" className="settings__back">
      ← Settings
    </Link>
  );
}
