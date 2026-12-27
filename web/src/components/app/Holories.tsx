"use client";

import { useRouter, useSearchParams } from "next/navigation";
import { useState, useTransition } from "react";

import { followUserAction, removeFollowerAction, unfollowUserAction } from "@/app/app/actions";
import { Avatar } from "@/components/ui/Avatar";
import type { FlowResult, FollowPerson, User } from "@/lib/auth/flows";
import { useMessaging } from "@/lib/messaging/useMessaging";
import { filterPeople, parseTab, personName, type PeopleTab } from "@/lib/people";

import { FindPeople } from "./FindPeople";
import { useNotes } from "./Notes";
import { useOpenProfile } from "./OpenProfile";
import { Orbit } from "./Orbit";
import { useStartChat } from "./useStartChat";

const TABS: Record<PeopleTab, { label: string; empty: string }> = {
  circle: { label: "Circle", empty: "Your Circle is empty. When you and someone add each other, they show up here." },
  followers: { label: "Added you", empty: "No one has added you yet. Find people and say hello; they can add you." },
  following: { label: "You added", empty: "You haven’t added anyone yet. Find people to add." },
};

export function Holories({ me, result }: { me: User; result: FlowResult<{ people: FollowPerson[] }> }) {
  const router = useRouter();
  const tab = parseTab(useSearchParams().get("tab"));
  const [orbit, setOrbit] = useState(false);
  const [query, setQuery] = useState("");
  const [retrying, retry] = useTransition();

  return (
    <section className="page people-page" aria-labelledby="holories-title">
      <h1 id="holories-title" className="page__title">
        Holories
      </h1>
      {!result.ok ? (
        <div className="page__empty">
          <p className="alert" role="alert">
            {result.message}
          </p>
          <button type="button" className="btn btn--ghost" disabled={retrying} onClick={() => retry(() => router.refresh())}>
            {retrying ? "Loading…" : "Try again"}
          </button>
        </div>
      ) : (
        <>
          <div className="conv-list__filter" role="group" aria-label="View">
            {([false, true] as const).map((value) => (
              <button key={String(value)} type="button" aria-pressed={orbit === value} onClick={() => setOrbit(value)}>
                {value ? "Orbit" : "List"}
              </button>
            ))}
          </div>
          {orbit ? (
            <Orbit me={me} people={filterPeople(result.people, "circle")} empty={TABS.circle.empty} />
          ) : (
            <>
              <div className="conv-list__filter" role="group" aria-label="Show">
                {(Object.keys(TABS) as PeopleTab[]).map((key) => (
                  <button
                    key={key}
                    type="button"
                    aria-pressed={tab === key}
                    onClick={() => window.history.replaceState(null, "", `?tab=${key}`)}
                  >
                    {TABS[key].label} <span className="people-page__count">{filterPeople(result.people, key).length}</span>
                  </button>
                ))}
              </div>
              <input
                type="search"
                className="input"
                aria-label="Search by name or username"
                placeholder="Search by name or username"
                maxLength={64}
                value={query}
                onChange={(e) => setQuery(e.target.value)}
              />
              <People tab={tab} query={query} people={result.people} />
              {result.people.length >= 1000 && <p className="muted">Only the first 1000 people are shown.</p>}
            </>
          )}
        </>
      )}
    </section>
  );
}

function People({ tab, query, people }: { tab: PeopleTab; query: string; people: FollowPerson[] }) {
  const shown = filterPeople(people, tab, query);
  const openProfile = useOpenProfile();
  const startChat = useStartChat();
  const { notes } = useNotes();
  const { presence } = useMessaging();
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  // The person who added me, waiting for "Remove" to be confirmed.
  const [removing, setRemoving] = useState<string | null>(null);
  // Focus goes back to the button whose question was cancelled.
  const [cancelled, setCancelled] = useState<string | null>(null);

  async function run(username: string, action: (username: string) => Promise<FlowResult>) {
    setBusy(username);
    setError(null);
    // A successful action revalidates, which sends this page a fresh list.
    const res = await action(username).catch(() => null);
    if (!res?.ok) setError(res?.message ?? "Action failed. Try again.");
    else setRemoving(null);
    setBusy(null);
  }

  return (
    <>
      {error && (
        <p className="alert" role="alert">
          {error}
        </p>
      )}
      {shown.length === 0 ? (
        query.trim() ? (
          <p className="muted">No one here matches “{query.trim()}”.</p>
        ) : (
          <div className="page__empty">
            <p className="muted">{TABS[tab].empty}</p>
            <FindPeople />
          </div>
        )
      ) : (
        <ul className="page__list">
          {shown.map((p) => {
            const name = personName(p);
            return (
              <li key={p.id} className="person">
                <button type="button" className="person__who" onClick={() => openProfile(p.username)}>
                  <Avatar src={p.avatarUrl} alt={name} size="lg" />
                  <span>
                    <span className="person__name">{name}</span>
                    <span className="person__note">
                      @{p.username}
                      {presence[p.id]?.online && <span className="people-page__online">Online</span>}
                    </span>
                    {notes[p.id] && <span className="people-page__note">“{notes[p.id]}”</span>}
                  </span>
                </button>
                {!(tab === "followers" && removing === p.username) && (
                  <div className="person__actions">
                    <button
                      type="button"
                      className="btn btn--primary btn--sm"
                      disabled={busy !== null}
                      onClick={() => {
                        setBusy(p.username);
                        setError(null);
                        void startChat(p.username).then((failed) => {
                          setError(failed);
                          setBusy(null);
                        });
                      }}
                    >
                      Message
                    </button>
                    {/* Not beside the other "Remove": the two read too much alike. */}
                    {!(tab === "followers" && p.youFollow) && (
                      <button
                        type="button"
                        className="btn btn--ghost btn--sm"
                        disabled={busy !== null}
                        onClick={() => void run(p.username, p.youFollow ? unfollowUserAction : followUserAction)}
                      >
                        {p.youFollow ? "Remove" : p.followsYou ? "Add back" : "Add"}
                      </button>
                    )}
                    {tab === "followers" && (
                      <button
                        type="button"
                        className="btn btn--ghost btn--sm"
                        disabled={busy !== null}
                        autoFocus={cancelled === p.username}
                        onClick={() => setRemoving(p.username)}
                      >
                        Remove
                      </button>
                    )}
                  </div>
                )}
                {tab === "followers" && removing === p.username && (
                  <div className="people-page__confirm" role="alertdialog" aria-label={`Stop ${name} having you added`}>
                    <span>Remove @{p.username}? They will no longer have you added.</span>
                    <button type="button" className="btn btn--ghost btn--sm" disabled={busy !== null} autoFocus onClick={() => {
                      setCancelled(p.username);
                      setRemoving(null);
                    }}>
                      Cancel
                    </button>
                    <button
                      type="button"
                      className="btn btn--danger btn--sm"
                      disabled={busy !== null}
                      onClick={() => void run(p.username, removeFollowerAction)}
                    >
                      Remove
                    </button>
                  </div>
                )}
              </li>
            );
          })}
        </ul>
      )}
    </>
  );
}
