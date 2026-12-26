"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";

import { Avatar } from "@/components/ui/Avatar";
import { useMessaging } from "@/lib/messaging/useMessaging";

/** Your people as circles above the chat list; tap one to chat. */
export function PeopleRow() {
  const { conversations, presence } = useMessaging();
  const pathname = usePathname();
  const online = (id: string) => Number(presence[id]?.online ?? false);
  // Online people first; otherwise the chat list's order.
  const people = conversations
    .filter((c) => c.status === "accepted")
    .sort((a, b) => online(b.peer.id) - online(a.peer.id));
  if (people.length === 0) return null;

  return (
    <ul className="people-row" aria-label="Your people">
      {people.map((c) => {
        const name = c.peer.displayName?.trim() || c.peer.username;
        return (
          <li key={c.id}>
            <Link href={`/app/c/${c.id}`} className="people-row__item" aria-current={pathname === `/app/c/${c.id}` ? "page" : undefined}>
              <span
                className={`people-row__ring${online(c.peer.id) ? " people-row__ring--online" : ""}${presence[c.peer.id]?.away ? " people-row__ring--away" : ""}`}
                aria-hidden="true"
              >
                <Avatar src={c.peer.avatarUrl} alt={name} size="lg" />
              </span>
              <span className="people-row__name">{name.split(" ")[0]}</span>
              {(online(c.peer.id) === 1 || presence[c.peer.id]?.away) && (
                <span className="sr-only"> ({presence[c.peer.id]?.away ? "away" : "online"})</span>
              )}
            </Link>
          </li>
        );
      })}
    </ul>
  );
}
