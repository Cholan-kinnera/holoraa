"use client";

import Link from "next/link";
import { useState } from "react";

import { Avatar } from "@/components/ui/Avatar";
import type { FollowPerson, User, UserSummary } from "@/lib/auth/flows";
import { chatName, ownName } from "@/lib/messaging/look";
import { useMessaging } from "@/lib/messaging/useMessaging";
import { personName } from "@/lib/people";

import { FindPeople } from "./FindPeople";
import { NoteEditor } from "./NoteEditor";
import { useNotes } from "./Notes";
import { useOpenProfile } from "./OpenProfile";

const CIRCLE_SHOWN = 12;
const KEPT_SHOWN = 6;

/** My own profile: who I am, my note, my Circle and the moments I keep with people. */
export function ProfileHeader({
  user,
  counts,
  circle,
}: {
  user: User;
  counts: UserSummary | null;
  /** Null when the list couldn't be loaded. */
  circle: FollowPerson[] | null;
}) {
  const { notes } = useNotes();
  const { conversations, presence } = useMessaging();
  const openProfile = useOpenProfile();
  const [editing, setEditing] = useState(false);
  const [copied, setCopied] = useState(false);
  const name = user.displayName || user.username || "";
  const note = notes[user.id] ?? "";
  const chats = conversations.filter((c) => c.status === "accepted" && !c.group).slice(0, KEPT_SHOWN);

  async function share() {
    try {
      await navigator.clipboard.writeText(`@${user.username}`);
      setCopied(true);
    } catch {
      // Clipboard access refused: the username is on screen to copy by hand.
    }
  }

  return (
    <>
      <header className="profile-head">
        <div className="profile-head__face">
          <button
            type="button"
            className={note ? "note-bubble" : "note-bubble note-bubble--empty"}
            aria-label={note ? `Your note: ${note}. Change it` : "Add a note"}
            aria-expanded={editing}
            onClick={() => setEditing(true)}
          >
            {note || "Add a note"}
          </button>
          <Avatar src={user.avatarUrl} alt={name} size="2xl" />
        </div>
        <div className="profile-head__body">
          <h1 id="profile-title" className="profile-head__name">
            {name}
          </h1>
          <p className="muted">@{user.username}</p>
          {user.bio && <p className="profile-head__bio">{user.bio}</p>}
        </div>
        {editing && <NoteEditor current={note} onClose={() => setEditing(false)} />}
        <p className="profile-head__counts">
          {circle && (
            <Link href="/app/holories?tab=circle">
              <strong>{circle.length}</strong> in Circle
            </Link>
          )}
          {counts?.followersCount !== undefined && (
            <>
              <Link href="/app/holories?tab=followers">
                <strong>{counts.followersCount}</strong> added you
              </Link>
              <Link href="/app/holories?tab=following">
                <strong>{counts.followingCount}</strong> you added
              </Link>
            </>
          )}
        </p>
        <div className="profile-head__actions">
          <Link href="/app/settings/account" className="btn btn--ghost btn--sm">
            Edit profile
          </Link>
          <Link href="/app/settings" className="btn btn--ghost btn--sm">
            Settings
          </Link>
          <button type="button" className="btn btn--ghost btn--sm" onClick={() => void share()}>
            {copied ? "Username copied" : "Copy username"}
          </button>
        </div>
      </header>

      {circle && (
        <section className="profile-part" aria-labelledby="profile-circle">
          <div className="profile-part__head">
            <h2 id="profile-circle">Your Circle</h2>
            {circle.length > 0 && <Link href="/app/holories?tab=circle">See all</Link>}
          </div>
          {circle.length === 0 ? (
            <div className="profile-part__empty">
              <p className="muted">When you and someone add each other, they join your Circle.</p>
              <FindPeople />
            </div>
          ) : (
            <ul className="people-row">
              {circle.slice(0, CIRCLE_SHOWN).map((p) => (
                <li key={p.id}>
                  <button type="button" className="people-row__item" onClick={() => openProfile(p.username)}>
                    {notes[p.id] && <span className="note-bubble">{notes[p.id]}</span>}
                    <span className={`people-row__ring${presence[p.id]?.online ? " people-row__ring--online" : ""}`} aria-hidden="true">
                      <Avatar src={p.avatarUrl} alt={personName(p)} size="lg" />
                    </span>
                    <span className="people-row__name">{personName(p)}</span>
                    {presence[p.id]?.online && <span className="sr-only"> (online)</span>}
                  </button>
                </li>
              ))}
            </ul>
          )}
        </section>
      )}

      {chats.length > 0 && (
        <section className="profile-part" aria-labelledby="profile-kept">
          <div className="profile-part__head">
            <h2 id="profile-kept">Moments you keep</h2>
          </div>
          <p className="muted">Messages you both chose to keep. Only you and that person can open them.</p>
          <ul className="profile-kept">
            {chats.map((c) => (
              <li key={c.id}>
                <Link href={`/app/c/${c.id}/holorie`}>
                  <Avatar src={c.peer.avatarUrl} alt={ownName(c.peer)} size="lg" />
                  <span>You and {chatName(c)}</span>
                </Link>
              </li>
            ))}
          </ul>
        </section>
      )}
    </>
  );
}
