"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useState } from "react";

import { getNotificationsAction } from "@/app/app/actions";
import { useMessaging } from "@/lib/messaging/useMessaging";

const ITEMS = [
  { href: "/app", label: "Chats", icon: "M4 5h16v11H9l-5 4z" },
  { href: "/app/requests", label: "Requests", icon: "M4 13l3-8h10l3 8v6H4zM4 13h5l1 2h4l1-2h5" },
  { href: "/app/notifications", label: "Notifications", icon: "M6 16V11a6 6 0 0 1 12 0v5l2 2H4zM10 20a2 2 0 0 0 4 0" },
  { href: "/app/profile", label: "Profile", icon: "M12 12a4 4 0 1 0 0-8 4 4 0 0 0 0 8zM4 20c1.5-4 4.5-5 8-5s6.5 1 8 5" },
] as const;

/** The four places in the app. A dot means something new; no counts. */
export function AppNav() {
  const pathname = usePathname() ?? "";
  const { conversations, currentUserId } = useMessaging();
  const hasRequests = conversations.some((c) => c.status === "pending" && c.initiatedBy !== currentUserId);
  const [hasNews, setHasNews] = useState(false);
  const onNotifications = pathname === "/app/notifications";
  // Changes when a chat is added or accepted.
  const chatState = `${conversations.length}:${conversations.filter((c) => c.status === "accepted").length}`;
  // Being on the page reads them, so drop the dot for when we leave.
  if (onNotifications && hasNews) setHasNews(false);

  // Look again after each navigation and whenever the chat list changes.
  // Followers have no live event, so they show up on the next of either.
  useEffect(() => {
    if (onNotifications) return;
    let live = true;
    getNotificationsAction()
      .then((res) => live && res.ok && setHasNews(res.notifications.some((n) => n.unread)))
      .catch(() => {});
    return () => {
      live = false;
    };
  }, [pathname, onNotifications, chatState]);

  const dot: Record<string, boolean> = {
    "/app/requests": hasRequests,
    "/app/notifications": hasNews,
  };

  return (
    <nav className="app-nav glass" aria-label="Main">
      {ITEMS.map((item) => {
        const current = item.href === "/app" ? pathname === "/app" || pathname.startsWith("/app/c/") : pathname === item.href;
        return (
          <Link key={item.href} href={item.href} className="app-nav__item" aria-current={current ? "page" : undefined}>
            <span className="app-nav__icon">
              <svg viewBox="0 0 24 24" width="22" height="22" aria-hidden="true" focusable="false" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round">
                <path d={item.icon} />
              </svg>
              {dot[item.href] && <span className="app-nav__dot" />}
            </span>
            <span className="app-nav__label">{item.label}</span>
            {dot[item.href] && <span className="sr-only"> (new)</span>}
          </Link>
        );
      })}
    </nav>
  );
}
