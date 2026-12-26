"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";

import { Avatar } from "@/components/ui/Avatar";
import { useMessaging } from "@/lib/messaging/useMessaging";

/** Your people as circles above the chat list; tap one to chat. */
export function PeopleRow() {
  const { conversations } = useMessaging();
  const pathname = usePathname();
  const people = conversations.filter((c) => c.status === "accepted");
  if (people.length === 0) return null;

  return (
    <ul className="people-row" aria-label="Your people">
      {people.map((c) => {
        const name = c.peer.displayName?.trim() || c.peer.username;
        return (
          <li key={c.id}>
            <Link href={`/app/c/${c.id}`} className="people-row__item" aria-current={pathname === `/app/c/${c.id}` ? "page" : undefined}>
              <span className="people-row__ring" aria-hidden="true">
                <Avatar src={c.peer.avatarUrl} alt={name} size="lg" />
              </span>
              <span className="people-row__name">{name.split(" ")[0]}</span>
            </Link>
          </li>
        );
      })}
    </ul>
  );
}
