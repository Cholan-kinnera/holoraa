"use client";

import Link from "next/link";
import { useEffect, useState } from "react";

import { getNotificationsAction, markNotificationsSeenAction } from "@/app/app/actions";
import { Avatar } from "@/components/ui/Avatar";
import type { Notification } from "@/lib/auth/flows";
import { formatRelativeTime } from "@/lib/time";

import { useOpenProfile } from "./OpenProfile";

const TEXT: Record<Notification["kind"], string> = {
  follow: "is now in your orbit",
  request: "sent you a message request",
  accepted: "accepted your message request",
  missed_call: "called you (missed call)",
};

export function Notifications() {
  const openProfile = useOpenProfile();
  const [state, setState] = useState<{ items: Notification[] | null; error: string | null; now: Date }>({
    items: null,
    error: null,
    now: new Date(0),
  });

  useEffect(() => {
    let live = true;
    getNotificationsAction()
      .then((res) => {
        if (!live) return;
        setState({ items: res.ok ? res.notifications : null, error: res.ok ? null : res.message, now: new Date() });
        // Seen only once they are on screen.
        if (res.ok && res.notifications.some((n) => n.unread)) void markNotificationsSeenAction(res.notifications[0]!.at);
      })
      .catch(() => live && setState({ items: null, error: "Couldn’t load notifications.", now: new Date() }));
    return () => {
      live = false;
    };
  }, []);

  const { items, error, now } = state;

  return (
    <section className="page" aria-labelledby="notifications-title">
      <h1 id="notifications-title" className="page__title">
        Notifications
      </h1>
      {error ? (
        <p className="alert" role="alert">
          {error}
        </p>
      ) : items === null ? (
        <p className="muted">Loading…</p>
      ) : items.length === 0 ? (
        <p className="muted">Nothing yet. People new to your orbit and requests show up here.</p>
      ) : (
        <ul className="page__list">
          {items.map((n) => {
            const name = n.displayName || n.username;
            return (
              <li key={`${n.kind}:${n.username}:${n.at}`} className={n.unread ? "person person--unread" : "person"}>
                <button type="button" className="person__who" onClick={() => openProfile(n.username)}>
                  <Avatar src={n.avatarUrl} alt={name} size="lg" />
                  <span>
                    <span className="person__name">{name}</span>
                    <span className="person__note">
                      {TEXT[n.kind]} · {formatRelativeTime(n.at, now)}
                    </span>
                  </span>
                </button>
                {n.kind !== "follow" && (
                  <Link
                    className="btn btn--ghost btn--sm"
                    href={n.kind === "request" ? "/app/requests" : `/app/c/${n.conversationId}`}
                  >
                    {n.kind === "request" ? "Review" : "Open chat"}
                  </Link>
                )}
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}
