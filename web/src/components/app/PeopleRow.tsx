"use client";

import { chatName, ownName } from "@/lib/messaging/look";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useState } from "react";

import { Avatar } from "@/components/ui/Avatar";
import { useMessaging } from "@/lib/messaging/useMessaging";

import { NoteEditor } from "./NoteEditor";
import { useNotes } from "./Notes";

/**
 * Circles above the chat list: your note first, then your people and theirs.
 * Tap a person to chat; if they have a note, your message answers it.
 */
export function PeopleRow() {
  const { conversations, presence, currentUserId } = useMessaging();
  const { notes, answer } = useNotes();
  const [editing, setEditing] = useState(false);
  const mine = currentUserId ? (notes[currentUserId] ?? "") : "";
  const pathname = usePathname();
  const online = (id: string) => Number(presence[id]?.online ?? false);
  // Online people first; otherwise the chat list's order.
  const people = conversations
    .filter((c) => c.status === "accepted" && !c.group)
    .sort((a, b) => online(b.peer.id) - online(a.peer.id));
  return (
    <>
    <ul className="people-row" aria-label="Your people">
      <li>
        <button type="button" className="people-row__item" onClick={() => setEditing(true)} aria-expanded={editing}>
          <span className={mine ? "note-bubble" : "note-bubble note-bubble--empty"}>{mine || "Note…"}</span>
          <span className="people-row__ring people-row__ring--me" aria-hidden="true">
            +
          </span>
          <span className="people-row__name">Your note</span>
        </button>
      </li>
      {people.map((c) => {
        const name = chatName(c);
        return (
          <li key={c.id}>
            <Link
              href={`/app/c/${c.id}`}
              className="people-row__item"
              aria-current={pathname === `/app/c/${c.id}` ? "page" : undefined}
              onClick={(e) => {
                // Opening in a new tab leaves this one as it was.
                if (e.metaKey || e.ctrlKey || e.shiftKey) return;
                const body = notes[c.peer.id];
                answer(body ? { conversationId: c.id, userId: c.peer.id, body } : null);
              }}
            >
              {notes[c.peer.id] ? (
                <span className="note-bubble">{notes[c.peer.id]}</span>
              ) : (
                <span className="note-bubble note-bubble--none" aria-hidden="true" />
              )}
              <span
                className={`people-row__ring${online(c.peer.id) ? " people-row__ring--online" : ""}${presence[c.peer.id]?.away ? " people-row__ring--away" : ""}`}
                aria-hidden="true"
              >
                <Avatar src={c.peer.avatarUrl} alt={ownName(c.peer)} size="lg" />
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
    {editing && <NoteEditor current={mine} onClose={() => setEditing(false)} />}
    </>
  );
}
