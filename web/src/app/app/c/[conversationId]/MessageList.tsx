"use client";

import { Fragment, useMemo, useState } from "react";

import { MessageNote, MessageText, ReplyQuote } from "@/components/app/MessageText";
import { peek } from "@/lib/e2e/client";
import { isEnvelope } from "@/lib/e2e/envelope";
import { targetKey } from "@/lib/messaging/reply";
import type { MessageDeliveryStatus, UiMessage } from "@/lib/messaging/state";
import { buildThread } from "@/lib/messaging/thread";
import { formatClockTime, formatFullTimestamp } from "@/lib/time";
import { type ReactionsByMessage } from "@/lib/messaging/useChatFeel";

import { MessageMenu } from "./MessageMenu";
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
  onKeep,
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
  onKeep?: (message: UiMessage) => void;
  /** Show `content` as is, without decryption (the landing page demo). */
  plain?: boolean;
}) {
  const items = useMemo(() => buildThread(messages, currentUserId), [messages, currentUserId]);
  // The message whose menu is open.
  const [menu, setMenu] = useState<string | null>(null);

  // Temporary and unreadable messages can't be kept.
  const keepable = (m: UiMessage) => !m.temporary && (peek(m)?.kind ?? "unavailable") !== "unavailable";
  const usable = (m: UiMessage) => !m.isOptimistic && m.sequenceNum > 0;
  const gestures = useMessageGestures({
    onReply,
    onHold: (m) => setMenu(m.id),
    onDoubleTap: onReact && ((m) => onReact(m, "❤️")),
  });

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
            {item.messages.map((m) => {
              const actionable = !plain && usable(m) && !!(onReply || onReact || onDelete);
              return (
              <Fragment key={m.clientMessageId}>
                <div className="msg-row" data-message={m.id}>
                  <p
                    className={`msg msg--${m.deliveryStatus}${m.temporary ? " msg--temp" : ""}`}
                    title={formatFullTimestamp(m.createdAt)}
                    tabIndex={plain ? undefined : 0}
                    {...(actionable ? gestures(m) : {})}
                    // Right-click, the menu key and Shift+F10 all arrive here.
                    onContextMenu={(e) => {
                      if (!actionable) return;
                      e.preventDefault();
                      setMenu(m.id);
                    }}
                    onKeyDown={(e) => {
                      if (!actionable || e.key !== "Enter") return;
                      e.preventDefault();
                      setMenu(m.id);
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
                  {actionable && (
                    <span className="msg-actions">
                      {onReply && (
                        <button type="button" className="msg-action" aria-label="Reply" title="Reply" onClick={() => onReply(m)}>
                          ↩
                        </button>
                      )}
                      <button
                        type="button"
                        className="msg-action"
                        aria-label="Message options"
                        title="Message options"
                        aria-expanded={menu === m.id}
                        onClick={() => setMenu(menu === m.id ? null : m.id)}
                      >
                        ⋯
                      </button>
                    </span>
                  )}
                </div>
                {menu === m.id && actionable && (
                  <MessageMenu
                    onClose={() => setMenu(null)}
                    onReply={onReply && (() => onReply(m))}
                    onReact={onReact && ((emoji) => onReact(m, emoji))}
                    onKeep={onKeep && keepable(m) ? () => onKeep(m) : undefined}
                    onDelete={item.mine && onDelete ? () => onDelete(m.id) : undefined}
                  />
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
              );
            })}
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
