"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useState, type ReactNode } from "react";

import { getNotificationsAction } from "@/app/app/actions";
import { BrandMark } from "@/components/ui/Brand";
import { useMessaging } from "@/lib/messaging/useMessaging";

const ITEMS = [
  { href: "/app", label: "Chats", icon: "M4 5h16v11H9l-5 4z" },
  { href: "/app/requests", label: "Requests", icon: "M4 13l3-8h10l3 8v6H4zM4 13h5l1 2h4l1-2h5" },
  { href: "/app/notifications", label: "Notifications", icon: "M6 16V11a6 6 0 0 1 12 0v5l2 2H4zM10 20a2 2 0 0 0 4 0" },
  { href: "/app/profile", label: "Profile", icon: "M12 12a4 4 0 1 0 0-8 4 4 0 0 0 0 8zM4 20c1.5-4 4.5-5 8-5s6.5 1 8 5" },
] as const;

const HEART = "M12 20s-8-4.7-8-10.5A4.5 4.5 0 0 1 12 7a4.5 4.5 0 0 1 8 2.5C20 15.3 12 20 12 20z";

/**
 * The places in the app, a rail on desktop and a bar on phones. A dot means
 * something new; no counts. On phones, notifications is the heart at the top
 * of the chat list instead of a bar item.
 */
export function AppNav({ account }: { account?: ReactNode }) {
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

  const icon = (path: string, size: number) => (
    <svg viewBox="0 0 24 24" width={size} height={size} aria-hidden="true" focusable="false" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round">
      <path d={path} />
    </svg>
  );

  return (
    <>
      <nav className="app-nav" aria-label="Main">
        {/* Inside the app the symbol alone carries the brand. */}
        <Link href="/app" className="app-nav__brand" aria-label="Holoraa home">
          <BrandMark size={32} />
        </Link>
        {ITEMS.map((item) => {
          const current =
            pathname === item.href ||
            (item.href === "/app" && pathname.startsWith("/app/c/")) ||
            (item.href === "/app/profile" && pathname.startsWith("/app/settings"));
          return (
            <Link key={item.href} href={item.href} className="app-nav__item" data-to={item.label} aria-current={current ? "page" : undefined}>
              <span className="app-nav__icon">
                {icon(item.icon, 22)}
                {dot[item.href] && <span className="app-nav__dot" />}
              </span>
              <span className="app-nav__label">{item.label}</span>
              {dot[item.href] && <span className="sr-only"> (new)</span>}
            </Link>
          );
        })}
        <div className="app-nav__account">{account}</div>
      </nav>
      <Link href="/app/notifications" className="app-heart" aria-label={hasNews ? "Notifications (new)" : "Notifications"}>
        {icon(HEART, 24)}
        {hasNews && <span className="app-nav__dot" />}
      </Link>
    </>
  );
}
