"use client";

import type { CSSProperties } from "react";

import { Avatar } from "@/components/ui/Avatar";
import type { FollowPerson, User } from "@/lib/auth/flows";
import { personName } from "@/lib/people";
import { useMessaging } from "@/lib/messaging/useMessaging";

import { FindPeople } from "./FindPeople";
import { useNotes } from "./Notes";
import { useOpenProfile, useOpenSearch } from "./OpenProfile";

/** More than this no longer fits a 360px screen; the rest are in the list. */
const MAX = 24;
const INNER = 8;
/** A small Circle keeps this many places, so the ring never looks bare. */
const PLACES = 6;

/** Percent positions on one ring, starting at the top. */
function place(index: number, count: number, radius: number, turn: number): CSSProperties {
  const angle = ((index + turn) / count) * 2 * Math.PI - Math.PI / 2;
  return {
    left: `${(50 + radius * Math.cos(angle)).toFixed(2)}%`,
    top: `${(50 + radius * Math.sin(angle)).toFixed(2)}%`,
  };
}

/** Your Circle floating around you, by name. No ranking. */
export function Orbit({ me, people, empty }: { me: User; people: FollowPerson[]; empty: string }) {
  const { notes } = useNotes();
  const { presence } = useMessaging();
  const openProfile = useOpenProfile();
  const openSearch = useOpenSearch();
  const drawn = people.slice(0, MAX);
  const one = drawn.length <= INNER;
  const places = Math.max(drawn.length, PLACES);
  const myName = me.displayName || me.username || "You";

  return (
    <>
      <div className={one ? "orbit" : "orbit orbit--full"}>
        <div className="orbit__me">
          <Avatar src={me.avatarUrl} alt={myName} size="2xl" />
          <span>You</span>
        </div>
        <ul aria-label="Your Circle in orbit">
          {drawn.map((p, i) => {
            const name = personName(p);
            const note = notes[p.id];
            const online = presence[p.id]?.online;
            const spot = one
              ? place(i, places, 43, 0)
              : i < INNER
                ? place(i, INNER, 23, 0)
                : place(i - INNER, drawn.length - INNER, 43, 0.5);
            return (
              <li key={p.id} className="orbit__spot" style={spot}>
                <button
                  type="button"
                  className={online ? "orbit__person orbit__person--online" : "orbit__person"}
                  style={{ animationDelay: `${-(i % 7) * 0.9}s` }}
                  aria-label={`${name}${online ? ", online" : ""}${note ? `, note: ${note}` : ""}`}
                  title={name}
                  onClick={() => openProfile(p.username)}
                >
                  {note && <span className="note-bubble orbit__note">{note}</span>}
                  <Avatar src={p.avatarUrl} alt={name} size="lg" />
                </button>
              </li>
            );
          })}
        </ul>
        {/* Free places: shortcuts to search, which has its own button for keyboards and screen readers. */}
        {Array.from({ length: places - drawn.length }, (_, i) => (
          <button
            key={i}
            type="button"
            className="orbit__spot orbit__free"
            style={place(drawn.length + i, places, 43, 0)}
            tabIndex={-1}
            aria-hidden="true"
            onClick={openSearch}
          >
            +
          </button>
        ))}
      </div>
      {people.length < PLACES && (
        <div className="people-page__none">
          <p className="muted">{people.length === 0 ? empty : "There’s room for more."}</p>
          <FindPeople />
        </div>
      )}
      {people.length > MAX && <p className="muted people-page__none">{people.length - MAX} more in the list.</p>}
    </>
  );
}
