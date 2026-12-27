"use client";

import Link from "next/link";
import { useCallback, useEffect, useRef, useState } from "react";

import { getKeptAction, unkeepMessageAction } from "@/app/app/messages/actions";
import { MessageNote, MessageText } from "@/components/app/MessageText";
import { isEnvelope } from "@/lib/e2e/envelope";
import type { FlowResult, Message } from "@/lib/messaging/flows";
import { groupByDay } from "@/lib/messaging/thread";
import { useMessaging } from "@/lib/messaging/useMessaging";
import { formatClockTime, formatFullTimestamp } from "@/lib/time";

const failed = (message: string) => ({ ok: false as const, message });

/** The messages two people keep. Fetched here, so days and times are the viewer's own. */
export function HolorieView({ conversationId, peerName }: { conversationId: string; peerName: string }) {
  const { currentUserId, deletedIds } = useMessaging();
  const [result, setResult] = useState<FlowResult<{ messages: Message[] }> | null>(null);
  // The message waiting for "Remove" to be confirmed, and the one whose question was cancelled.
  const [removing, setRemoving] = useState<string | null>(null);
  const [cancelled, setCancelled] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const titleRef = useRef<HTMLHeadingElement>(null);

  const load = useCallback(
    () => getKeptAction(conversationId).catch(() => failed("Couldn’t load Our Holorie.")).then(setResult),
    [conversationId],
  );
  useEffect(() => {
    void load();
  }, [load]);

  async function remove(messageId: string) {
    setBusy(true);
    setError(null);
    const res = await unkeepMessageAction(conversationId, messageId).catch(() =>
      failed("Couldn’t remove this message."),
    );
    setBusy(false);
    if (!res.ok) {
      setError(res.message);
      return;
    }
    setRemoving(null);
    setResult((r) => (r?.ok ? { ok: true, messages: r.messages.filter((m) => m.id !== messageId) } : r));
    titleRef.current?.focus();
  }

  // Deleted for everyone while this page is open.
  const messages = result?.ok ? result.messages.filter((m) => !deletedIds?.has(m.id)) : [];

  return (
    <section className="page kept-page" aria-labelledby="holorie-title">
      <Link href={`/app/c/${conversationId}`} className="link-button">
        ← Back to chat
      </Link>
      <h1 id="holorie-title" className="page__title" ref={titleRef} tabIndex={-1}>
        Our Holorie
      </h1>
      <p className="muted">With {peerName}</p>
      {result === null ? (
        <p className="muted" role="status">
          Loading Our Holorie…
        </p>
      ) : !result.ok ? (
        <div className="page__empty">
          <p className="alert" role="alert">
            {result.message}
          </p>
          <button
            type="button"
            className="btn btn--ghost"
            onClick={() => {
              setResult(null);
              void load();
            }}
          >
            Try again
          </button>
        </div>
      ) : messages.length === 0 ? (
        <div className="page__empty">
          <p className="muted">
            Nothing kept yet. In your chat, open a message’s options (⋯, right-click, or hold on a phone) and choose
            “Keep in Our Holorie”.
          </p>
        </div>
      ) : (
        groupByDay(messages).map((day) => (
          <section key={new Date(day.messages[0]!.createdAt).toDateString()} className="page__list" aria-label={day.label}>
            <h2>{day.label}</h2>
            <ul className="page__list">
              {day.messages.map((m) => {
                const sender = m.senderId === currentUserId ? "You" : peerName;
                return (
                  <li key={m.id} className="kept">
                    <span className="person__note">
                      {sender} ·{" "}
                      <time dateTime={m.createdAt} title={formatFullTimestamp(m.createdAt)}>
                        {formatClockTime(m.createdAt)}
                      </time>
                    </span>
                    <p>
                      <MessageText conversationId={conversationId} message={m} files />
                    </p>
                    <MessageNote conversationId={conversationId} message={m} />
                    {!isEnvelope(m.content) && <span className="msg-note msg-note--warn">Not end-to-end encrypted</span>}
                    {removing === m.id ? (
                      <div className="kept__actions" role="alertdialog" aria-label="Remove from Our Holorie">
                        <span role="status">{error ?? `Remove for you and ${peerName}? The message stays in the chat.`}</span>
                        <button
                          type="button"
                          className="btn btn--ghost btn--sm"
                          disabled={busy}
                          autoFocus
                          onClick={() => {
                            setCancelled(m.id);
                            setRemoving(null);
                          }}
                        >
                          Cancel
                        </button>
                        <button type="button" className="btn btn--danger btn--sm" disabled={busy} onClick={() => void remove(m.id)}>
                          {busy ? "Removing…" : "Remove"}
                        </button>
                      </div>
                    ) : (
                      <div className="kept__actions">
                        <button
                          type="button"
                          className="btn btn--ghost btn--sm"
                          disabled={busy}
                          autoFocus={cancelled === m.id}
                          onClick={() => {
                            setError(null);
                            setCancelled(null);
                            setRemoving(m.id);
                          }}
                        >
                          Remove
                        </button>
                      </div>
                    )}
                  </li>
                );
              })}
            </ul>
          </section>
        ))
      )}
    </section>
  );
}
