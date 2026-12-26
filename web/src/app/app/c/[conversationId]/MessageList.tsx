"use client";

import { Fragment, useEffect, useMemo, useState } from "react";

import { MessageNote, MessageText, ReplyQuote } from "@/components/app/MessageText";
import { isEnvelope } from "@/lib/e2e/envelope";
import { targetKey } from "@/lib/messaging/reply";
import type { MessageDeliveryStatus, UiMessage } from "@/lib/messaging/state";
import { buildThread } from "@/lib/messaging/thread";
import { formatClockTime, formatFullTimestamp } from "@/lib/time";
import { REACTIONS, type ReactionsByMessage } from "@/lib/messaging/useChatFeel";

import { Reactions } from "./Reactions";
import { useMessageGestures } from "./useMessageGestures";

const STATUS_LABEL: Record<MessageDeliveryStatus, string> = {
  sending: "Sending",
  sent: "Sent",
  delivered: "Delivered",
  read: "Read",
  failed: "Not sent",
};

/** Delivery indicator for my own messages: clock, one tick, two ticks, or two accent ticks. */
export function StatusTick({ status }: { status: MessageDeliveryStatus }) {
  const label = STATUS_LABEL[status];
  if (status === "failed") {
    return <span className="msg-status msg-status--failed">{label}</span>;
  }
  return (
    <span className={`msg-status msg-status--${status}`} role="img" aria-label={label} title={label}>
      <svg viewBox="0 0 18 12" width="18" height="12" aria-hidden="true" focusable="false">
        {status === "sending" ? (
          <>
            <circle cx="9" cy="6" r="4.75" fill="none" stroke="currentColor" strokeWidth="1.4" />
            <path d="M9 3.6V6l1.7 1.1" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" />
          </>
        ) : (
          <>
            <path
              d="M1.5 6.5 4.6 9.5 11 2.5"
              fill="none"
              stroke="currentColor"
              strokeWidth="1.6"
              strokeLinecap="round"
              strokeLinejoin="round"
            />
            {status !== "sent" && (
              <path
                d="M7.6 9.2 7.9 9.5 14.3 2.5"
                fill="none"
                stroke="currentColor"
                strokeWidth="1.6"
                strokeLinecap="round"
                strokeLinejoin="round"
              />
            )}
          </>
        )}
      </svg>
    </span>
  );
}

/**
 * Chronological message thread: day separators, then bubbles grouped by
 * sender. Time and delivery status sit under the last bubble of each group.
 */
export function MessageList({
  messages,
  currentUserId,
  onRetry,
  onDelete,
  onReply,
  onReact,
  reactions,
  plain = false,
}: {
  messages: UiMessage[];
  currentUserId: string | null;
  /** Resends a failed message by its client id. */
  onRetry?: (clientMessageId: string) => void;
  /** Deletes one of my own sent messages for everyone. */
  onDelete?: (messageId: string) => Promise<{ ok: boolean; error?: string }>;
  onReply?: (message: UiMessage) => void;
  /** Sets my reaction, or removes it when emoji is null. */
  onReact?: (message: UiMessage, emoji: string | null) => void;
  reactions?: ReactionsByMessage;
  /** Show `content` as is, without decryption (the landing page demo). */
  plain?: boolean;
}) {
  const items = useMemo(() => buildThread(messages, currentUserId), [messages, currentUserId]);
  // The message whose delete is being confirmed, and the last delete error.
  const [confirming, setConfirming] = useState<string | null>(null);
  const [deleteError, setDeleteError] = useState<string | null>(null);
  const [deleting, setDeleting] = useState(false);
  // The message whose reaction choices are open.
  const [picking, setPicking] = useState<string | null>(null);

  // A tap or click anywhere else closes the reaction choices.
  useEffect(() => {
    if (!picking) return;
    const close = (e: Event) => {
      if (!(e.target as Element).closest?.(".msg-picker, .msg-actions")) setPicking(null);
    };
    document.addEventListener("pointerdown", close);
    return () => document.removeEventListener("pointerdown", close);
  }, [picking]);

  const usable = (m: UiMessage) => !m.isOptimistic && m.sequenceNum > 0;
  const gestures = useMessageGestures({
    onReply,
    onHold: onReact && ((m) => setPicking(m.id)),
    onDoubleTap: onReact && ((m) => onReact(m, "❤️")),
  });

  const confirmDelete = async (messageId: string) => {
    if (!onDelete) return;
    setDeleting(true);
    const res = await onDelete(messageId);
    setDeleting(false);
    if (res.ok) {
      setConfirming(null);
      setDeleteError(null);
    } else {
      setDeleteError(res.error ?? "Couldn't delete this message.");
    }
  };

  // Messages from before encryption come first and share one divider. Plain text
  // after an encrypted message should not exist, so each one is called out.
  const all = plain ? [] : items.flatMap((item) => (item.kind === "day" ? [] : item.messages));
  const firstNew = all.findIndex((m) => m.isOptimistic || isEnvelope(m.content));
  const oldCount = firstNew === -1 ? all.length : firstNew;
  const lastOldKey = all[oldCount - 1]?.clientMessageId;
  const stray = new Set(
    all.slice(oldCount).filter((m) => !m.isOptimistic && !isEnvelope(m.content)).map((m) => m.clientMessageId),
  );

  return (
    <ol className="thread__list" aria-label="Messages">
      {items.map((item) => {
        if (item.kind === "day") {
          return (
            <li key={item.key} className="day-sep">
              <span className="day-sep__label">{item.label}</span>
            </li>
          );
        }

        const last = item.messages[item.messages.length - 1]!;
        return (
          <li key={item.key} className={item.mine ? "msg-group msg-group--mine" : "msg-group"}>
            {item.messages.map((m) => (
              <Fragment key={m.clientMessageId}>
                <div className="msg-row" data-message={m.id}>
                  <p
                    className={`msg msg--${m.deliveryStatus}${m.temporary ? " msg--temp" : ""}`}
                    title={formatFullTimestamp(m.createdAt)}
                    tabIndex={plain ? undefined : 0}
                    {...(!plain && usable(m) && (onReply || onReact) ? gestures(m) : {})}
                    // Holding is for reactions here, not the browser's menu.
                    onContextMenu={(e) => {
                      if (onReact && window.matchMedia?.("(hover: none)").matches) e.preventDefault();
                    }}
                  >
                    <span className="sr-only">{item.mine ? "You: " : ""}</span>
                    {!plain && <ReplyQuote conversationId={m.conversationId} message={m} messages={messages} />}
                    {plain ? m.content : (
                      <span data-body>
                        <MessageText conversationId={m.conversationId} message={m} />
                      </span>
                    )}
                    {m.deliveryStatus === "failed" && <span className="sr-only"> (not sent)</span>}
                  </p>
                  {!m.isOptimistic && m.sequenceNum > 0 && (onReply || onReact) && (
                    <span className="msg-actions">
                      {onReply && (
                        <button type="button" className="msg-action" aria-label="Reply" title="Reply" onClick={() => onReply(m)}>
                          ↩
                        </button>
                      )}
                      {onReact && (
                        <button
                          type="button"
                          className="msg-action"
                          aria-label="React"
                          title="React"
                          aria-expanded={picking === m.id}
                          onClick={() => setPicking(picking === m.id ? null : m.id)}
                        >
                          ☺
                        </button>
                      )}
                    </span>
                  )}
                  {item.mine && onDelete && !m.isOptimistic && m.sequenceNum > 0 && confirming !== m.id && (
                    <button
                      type="button"
                      className="msg-delete"
                      aria-label="Delete message"
                      title="Delete for everyone"
                      onClick={() => {
                        setConfirming(m.id);
                        setDeleteError(null);
                      }}
                    >
                      <svg viewBox="0 0 16 16" width="14" height="14" aria-hidden="true" focusable="false">
                        <path
                          d="M3 4.5h10M6.5 4.5V3h3v1.5M4.5 4.5l.6 8.5h5.8l.6-8.5"
                          fill="none"
                          stroke="currentColor"
                          strokeWidth="1.3"
                          strokeLinecap="round"
                          strokeLinejoin="round"
                        />
                      </svg>
                    </button>
                  )}
                </div>
                {picking === m.id && onReact && (
                  <div className="msg-picker" role="group" aria-label="Choose a reaction">
                    {REACTIONS.map((emoji) => (
                      <button
                        key={emoji}
                        type="button"
                        onClick={() => {
                          setPicking(null);
                          onReact(m, emoji);
                        }}
                      >
                        {emoji}
                      </button>
                    ))}
                    {/* Holding replaces the browser's own copy menu on touch. */}
                    <button
                      type="button"
                      className="msg-picker__copy"
                      onClick={(e) => {
                        const body = e.currentTarget.closest(".msg-group")?.querySelector(`[data-message="${m.id}"] [data-body]`);
                        void navigator.clipboard?.writeText(body?.textContent ?? "");
                        setPicking(null);
                      }}
                    >
                      Copy
                    </button>
                  </div>
                )}
                {!plain && reactions?.[m.id] && (
                  <Reactions
                    conversationId={m.conversationId}
                    target={targetKey(m)}
                    reactions={Object.values(reactions[m.id]!)}
                    currentUserId={currentUserId}
                    onRemove={() => onReact?.(m, null)}
                  />
                )}
                {!plain && <MessageNote conversationId={m.conversationId} message={m} />}
                {stray.has(m.clientMessageId) && <span className="msg-note msg-note--warn">Not end-to-end encrypted</span>}
                {m.clientMessageId === lastOldKey && (
                  <p className="thread__legacy">Messages above were sent before encryption</p>
                )}
                {confirming === m.id && (
                  <div className="msg-confirm" role="group" aria-label="Delete this message for everyone?">
                    <span>{deleteError ?? "Delete for everyone?"}</span>
                    <button
                      type="button"
                      className="link-button link-button--danger"
                      disabled={deleting}
                      onClick={() => void confirmDelete(m.id)}
                    >
                      {deleting ? "Deleting…" : "Delete"}
                    </button>
                    <button type="button" className="link-button" disabled={deleting} onClick={() => setConfirming(null)}>
                      Cancel
                    </button>
                  </div>
                )}
                {m.deliveryStatus === "failed" && (
                  <p className="msg-failed" role="alert">
                    <span>{m.error || "Not sent."}</span>
                    {onRetry && (
                      <button type="button" className="link-button" onClick={() => onRetry(m.clientMessageId)}>
                        Retry
                      </button>
                    )}
                  </p>
                )}
              </Fragment>
            ))}
            <p className="msg-group__meta">
              <time dateTime={last.createdAt} title={formatFullTimestamp(last.createdAt)}>
                {formatClockTime(last.createdAt)}
              </time>
              {item.mine && last.deliveryStatus !== "failed" && <StatusTick status={last.deliveryStatus} />}
            </p>
          </li>
        );
      })}
    </ol>
  );
}
