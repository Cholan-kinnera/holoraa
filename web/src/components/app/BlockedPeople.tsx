"use client";

import { useEffect, useState } from "react";

import { getBlockedUsersAction, unblockUserAction } from "@/app/app/messages/actions";
import { Avatar } from "@/components/ui/Avatar";
import type { UserSummary } from "@/lib/auth/flows";

export function BlockedPeople() {
  const [users, setUsers] = useState<UserSummary[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);

  useEffect(() => {
    getBlockedUsersAction()
      .then((res) => (res.ok ? setUsers(res.users) : setError(res.message)))
      .catch(() => setError("Couldn’t load blocked people."));
  }, []);

  async function unblock(username: string) {
    setBusy(username);
    setError(null);
    const res = await unblockUserAction(username).catch(() => null);
    if (res?.ok) setUsers((list) => list?.filter((u) => u.username !== username) ?? null);
    else setError(res?.message ?? "Couldn’t unblock. Try again.");
    setBusy(null);
  }

  return (
    <section aria-labelledby="blocked-title">
      <h3 id="blocked-title">Blocked people</h3>
      {error && (
        <p className="alert" role="alert">
          {error}
        </p>
      )}
      {users === null ? (
        !error && <p className="muted">Loading…</p>
      ) : users.length === 0 ? (
        <p className="muted">You haven’t blocked anyone.</p>
      ) : (
        <ul className="page__list">
          {users.map((u) => {
            const name = u.displayName || u.username;
            return (
              <li key={u.username} className="person">
                <span className="person__who">
                  <Avatar src={u.avatarUrl} alt={name} size="lg" />
                  <span>
                    <span className="person__name">{name}</span>
                    <span className="person__note">@{u.username}</span>
                  </span>
                </span>
                <button type="button" className="btn btn--ghost btn--sm" disabled={busy !== null} onClick={() => void unblock(u.username)}>
                  Unblock
                </button>
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}
