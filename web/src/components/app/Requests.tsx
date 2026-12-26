"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";

import { Avatar } from "@/components/ui/Avatar";
import { useMessaging } from "@/lib/messaging/useMessaging";

import { FindPeople } from "./FindPeople";
import { useOpenProfile } from "./OpenProfile";

/** People who want to message you. Nothing is replied to until you accept. */
export function Requests() {
  const { conversations, conversationsLoading, conversationsError, refreshConversations, currentUserId, acceptRequest, declineRequest } =
    useMessaging();
  const openProfile = useOpenProfile();
  const router = useRouter();
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const requests = conversations.filter((c) => c.status === "pending" && c.initiatedBy !== currentUserId);

  async function choose(id: string, accept: boolean) {
    setBusy(id);
    setError(null);
    const res = await (accept ? acceptRequest(id) : declineRequest(id));
    setBusy(null);
    if (!res.ok) {
      setError(res.error ?? "Something went wrong. Try again.");
    } else if (accept) {
      router.push(`/app/c/${id}`);
    }
  }

  return (
    <section className="page" aria-labelledby="requests-title">
      <h1 id="requests-title" className="page__title">
        Message requests
      </h1>
      {error && (
        <p className="alert" role="alert">
          {error}
        </p>
      )}
      {conversationsError && (
        <p className="alert" role="alert">
          Couldn’t load requests.{" "}
          <button type="button" className="link-button" onClick={() => void refreshConversations()}>
            Retry
          </button>
        </p>
      )}
      {requests.length === 0 && conversationsError ? null : requests.length === 0 ? (
        conversationsLoading ? (
          <p className="muted">Loading…</p>
        ) : (
          <div className="page__empty">
            <p className="muted">No requests right now.</p>
            <FindPeople />
          </div>
        )
      ) : (
        <ul className="page__list">
          {requests.map((c) => {
            const name = c.peer.displayName || c.peer.username;
            return (
              <li key={c.id} className="person">
                <button type="button" className="person__who" onClick={() => openProfile(c.peer.username)}>
                  <Avatar src={c.peer.avatarUrl} alt={name} size="lg" />
                  <span>
                    <span className="person__name">{name}</span>
                    <span className="person__note">@{c.peer.username} wants to message you</span>
                  </span>
                </button>
                <span className="person__actions">
                  <button type="button" className="btn btn--primary btn--sm" disabled={busy === c.id} onClick={() => void choose(c.id, true)}>
                    Accept
                  </button>
                  <button type="button" className="btn btn--ghost btn--sm" disabled={busy === c.id} onClick={() => void choose(c.id, false)}>
                    Decline
                  </button>
                </span>
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}
