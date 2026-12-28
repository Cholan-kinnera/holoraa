"use client";

import { Fragment, memo, useLayoutEffect, useMemo, useRef, useState } from "react";

import { Avatar } from "@/components/ui/Avatar";
import { LoadedMessages, MessageNote, MessageText, ReplyQuote } from "@/components/app/MessageText";
import { peek } from "@/lib/e2e/client";
import { isEnvelope } from "@/lib/e2e/envelope";
import { targetKey } from "@/lib/messaging/reply";
import type { ChatNotice } from "@/lib/messaging/flows";
import { noticeText } from "@/lib/messaging/look";
import type { MessageDeliveryStatus, UiMessage } from "@/lib/messaging/state";
import { buildThread, type ThreadItem } from "@/lib/messaging/thread";
import { Phone } from "@/components/ui/Icons";
import { formatClockTime, formatFullTimestamp } from "@/lib/time";
import { type ReactionsByMessage } from "@/lib/messaging/useChatFeel";

import { MessageMenu, type MenuKind } from "./MessageMenu";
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

// Temporary and unreadable messages can't be kept.
const keepable = (m: UiMessage) => !m.temporary && (peek(m)?.kind ?? "unavailable") !== "unavailable";
const usable = (m: UiMessage) => !m.isOptimistic && m.sequenceNum > 0;

/**
 * Chronological message thread: day separators, then bubbles grouped by
 * sender. Time and delivery status sit inside each bubble.
 */
export function MessageList({
  messages,
  currentUserId,
  onRetry,
  onDelete,
  onReply,
  onReact,
  onKeep,
  onReport,
  reactions,
  plain = false,
  notices,
  peerName = "",
  peerOwnName = peerName,
  onChangeDetails,
  onCall,
  senders,
  faces,
  signed,
  seen,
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
  onReport?: (message: UiMessage) => void;
  /** Show `content` as is, without decryption (the landing page demo). */
  plain?: boolean;
  /** Lines about changes to the chat, oldest first. */
  notices?: ChatNotice[];
  peerName?: string;
  /** Their own name, when a nickname is shown instead. */
  peerOwnName?: string;
  onChangeDetails?: () => void;
  /** Calls the other person, from the newest call line. */
  onCall?: () => void;
  /** Names by user ID, in a group: shown above what others send. */
  senders?: ReadonlyMap<string, string>;
  /** Their pictures, in a group. */
  faces?: ReadonlyMap<string, string | null>;
  /** In a group, everyone a verified member list has named. */
  signed?: ReadonlySet<string>;
  /** A note under one message, such as who has seen it. */
  seen?: { id: string; text: string };
}) {
  const items = useMemo(
    () => buildThread(messages, currentUserId, undefined, undefined, notices),
    [messages, currentUserId, notices],
  );
  const loaded = useMemo(
    () => ({ messages, me: currentUserId, peerName, senders }),
    [messages, currentUserId, peerName, senders],
  );
  const newestNotice = notices?.at(-1)?.id;
  // The message whose menu (or emoji bar) is open.
  const [menu, setMenu] = useState<OpenMenu | null>(null);
  const latest = useRef({ onRetry, onDelete, onReply, onReact, onKeep, onReport });
  useLayoutEffect(() => {
    latest.current = { onRetry, onDelete, onReply, onReact, onKeep, onReport };
  });
  const act = useMemo<Actions>(
    () => ({
      setMenu,
      retry: (id) => latest.current.onRetry?.(id),
      remove: async (id) => (await latest.current.onDelete?.(id)) ?? { ok: false },
      reply: (m) => latest.current.onReply?.(m),
      react: (m, emoji) => latest.current.onReact?.(m, emoji),
      keep: (m) => latest.current.onKeep?.(m),
      report: (m) => latest.current.onReport?.(m),
    }),
    [],
  );
  const [retry, remove, reply, react, keep, report] = [!!onRetry, !!onDelete, !!onReply, !!onReact, !!onKeep, !!onReport];
  const can = useMemo<Abilities>(
    () => ({ retry, remove, reply, react, keep, report }),
    [retry, remove, reply, react, keep, report],
  );
  const hold = useMemo(() => (m: UiMessage) => act.setMenu({ id: m.id, kind: "all" }), [act]);
  const heart = useMemo(() => (m: UiMessage) => act.react(m, "❤️"), [act]);
  const gestures = useMessageGestures({
    onReply: reply ? act.reply : undefined,
    onHold: hold,
    onDoubleTap: react ? heart : undefined,
  });

  // Messages from before encryption come first and share one divider. Plain text
  // after an encrypted message should not exist, so each one is called out.
  const all = plain ? [] : items.flatMap((item) => (item.kind === "group" ? item.messages : []));
  const firstNew = all.findIndex((m) => m.isOptimistic || isEnvelope(m.content));
  const oldCount = firstNew === -1 ? all.length : firstNew;
  const lastOldKey = all[oldCount - 1]?.clientMessageId;
  const stray = new Set(
    all.slice(oldCount).filter((m) => !m.isOptimistic && !isEnvelope(m.content)).map((m) => m.clientMessageId),
  );

  return (
    <LoadedMessages value={loaded}>
    <ol className="thread__list" aria-label="Messages">
      {items.map((item) => {
        if (item.kind === "day") {
          return (
            <li key={item.key} className="day-sep">
              <span className="day-sep__label">{item.label}</span>
            </li>
          );
        }

        if (item.kind === "notice") {
          const { notice } = item;
          const isCall = notice.kind === "call";
          const action = isCall ? onCall : onChangeDetails;
          return (
            <li key={item.key} className="thread-event" title={formatFullTimestamp(notice.createdAt)}>
              {isCall && <Phone size={14} />}
              {noticeText(notice, notice.userId === currentUserId, { name: peerName, ownName: peerOwnName })}
              {isCall && <span className="thread-event__time">{formatClockTime(notice.createdAt)}</span>}
              {notice.id === newestNotice && action && (
                <button type="button" className="link-button" onClick={action}>
                  {!isCall ? "Change" : notice.userId === currentUserId ? "Call again" : "Call back"}
                </button>
              )}
            </li>
          );
        }

        const keys = item.messages.map((m) => m.clientMessageId);
        return (
          <MessageGroup
            key={item.key}
            item={item}
            currentUserId={currentUserId}
            menu={menu && item.messages.some((m) => m.id === menu.id) ? menu : null}
            reactions={reactions}
            strayKeys={keys.filter((k) => stray.has(k)).join()}
            legacyEnd={lastOldKey && keys.includes(lastOldKey) ? lastOldKey : null}
            gestures={gestures}
            act={act}
            can={can}
            plain={plain}
            sender={item.mine || !senders ? undefined : (senders.get(item.senderId) ?? "Unknown sender")}
            face={faces?.get(item.senderId)}
            unlisted={!item.mine && !!signed && !signed.has(item.senderId)}
            seen={seen && item.messages.some((m) => m.id === seen.id) ? seen.text : undefined}
          />
        );
      })}
    </ol>
    </LoadedMessages>
  );
}

type Group = Extract<ThreadItem, { kind: "group" }>;
type OpenMenu = { id: string; kind: MenuKind };

interface GroupProps {
  item: Group;
  currentUserId: string | null;
  /** The open menu, when it belongs to a message in this group. */
  menu: OpenMenu | null;
  reactions?: ReactionsByMessage;
  /** Client ids, comma separated, of plain messages that should not be. */
  strayKeys: string;
  /** The last message from before encryption, when it is in this group. */
  legacyEnd: string | null;
  gestures: ReturnType<typeof useMessageGestures>;
  act: Actions;
  can: Abilities;
  plain: boolean;
  sender?: string;
  face?: string | null;
  unlisted?: boolean;
  seen?: string;
}

/** What a message can do; the functions never change, so they don't cause a render. */
interface Actions {
  setMenu: (menu: OpenMenu | null) => void;
  retry: (clientMessageId: string) => void;
  remove: (messageId: string) => Promise<{ ok: boolean; error?: string }>;
  reply: (message: UiMessage) => void;
  react: (message: UiMessage, emoji: string | null) => void;
  keep: (message: UiMessage) => void;
  report: (message: UiMessage) => void;
}

interface Abilities {
  retry: boolean;
  remove: boolean;
  reply: boolean;
  react: boolean;
  keep: boolean;
  report: boolean;
}

/** Same people, same messages, same reactions: nothing to draw again. */
function sameGroup({ item: a, reactions: ra, ...restA }: GroupProps, { item: b, reactions: rb, ...restB }: GroupProps) {
  return (
    a.mine === b.mine &&
    a.messages.length === b.messages.length &&
    a.messages.every((m, i) => m === b.messages[i] && ra?.[m.id] === rb?.[m.id]) &&
    (Object.keys(restA) as (keyof typeof restA)[]).every((k) => restA[k] === restB[k])
  );
}

/** The same colour for the same name, readable on light and dark. */
const nameColor = (name: string) => `hsl(${[...name].reduce((h, c) => (h * 31 + c.codePointAt(0)!) % 360, 7)} 65% 58%)`;

/** One sender's run of bubbles. Skips rendering while it stays the same, so a long chat doesn't slow down. */
const MessageGroup = memo(function MessageGroup({
  item,
  currentUserId,
  menu,
  reactions,
  strayKeys,
  legacyEnd,
  gestures,
  act,
  can,
  plain,
  sender,
  face,
  unlisted,
  seen,
}: GroupProps) {
  const stray = strayKeys.split(",");
  const toggle = (id: string, kind: MenuKind) => act.setMenu(menu?.id === id && menu.kind === kind ? null : { id, kind });
        return (
          <li className={item.mine ? "msg-group msg-group--mine" : "msg-group"}>
            {sender && (
              <p className="msg-sender" style={{ color: nameColor(sender) }}>
                <span aria-hidden="true">
                  <Avatar src={face} alt={sender} size="sm" />
                </span>
                {sender}
              </p>
            )}
            {unlisted && <span className="msg-note msg-note--warn">Not on this group’s signed member list</span>}
            {item.messages.map((m) => {
              const actionable = !plain && usable(m) && (can.reply || can.react || can.remove || can.report);
              return (
              <Fragment key={m.clientMessageId}>
                <div className="msg-row" data-message={m.id} {...(actionable ? gestures.row(m) : {})}>
                  <p
                    className={`msg msg--${m.deliveryStatus}${m.temporary ? " msg--temp" : ""}`}
                    title={formatFullTimestamp(m.createdAt)}
                    tabIndex={plain ? undefined : 0}
                    {...(actionable ? gestures.bubble(m) : {})}
                    // Right-click, the menu key and Shift+F10 all arrive here.
                    onContextMenu={(e) => {
                      if (!actionable) return;
                      e.preventDefault();
                      act.setMenu({ id: m.id, kind: "all" });
                    }}
                    onKeyDown={(e) => {
                      // Enter on the quote inside the bubble is that button's own.
                      if (!actionable || e.key !== "Enter" || e.target !== e.currentTarget) return;
                      e.preventDefault();
                      act.setMenu({ id: m.id, kind: "all" });
                    }}
                  >
                    <span className="sr-only">{item.mine ? "You: " : ""}</span>
                    {!plain && <ReplyQuote conversationId={m.conversationId} message={m} />}
                    {plain ? m.content : (
                      <span data-body>
                        <MessageText conversationId={m.conversationId} message={m} files />
                      </span>
                    )}
                    {m.deliveryStatus === "failed" && <span className="sr-only"> (not sent)</span>}
                    {" "}
                    <span className="msg-meta">
                      <time dateTime={m.createdAt}>{formatClockTime(m.createdAt)}</time>
                      {item.mine && m.deliveryStatus !== "failed" && <StatusTick status={m.deliveryStatus} />}
                    </span>
                  </p>
                  {actionable && (
                    <span className="msg-actions">
                      {can.react && (
                        <button
                          type="button"
                          className="msg-action"
                          aria-label="React"
                          title="React"
                          aria-expanded={menu?.id === m.id && menu.kind === "react"}
                          onClick={() => toggle(m.id, "react")}
                        >
                          <svg viewBox="0 0 16 16" width="16" height="16" aria-hidden="true" focusable="false">
                            <path d="M8 1.75a6.25 6.25 0 1 0 0 12.5 6.25 6.25 0 0 0 0-12.5ZM5.2 9.4c.7 1 1.7 1.5 2.8 1.5s2.1-.5 2.8-1.5M5.9 6.2v.1M10.1 6.2v.1" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" />
                          </svg>
                        </button>
                      )}
                      <button
                        type="button"
                        className="msg-action"
                        aria-label="Message options"
                        title="Message options"
                        aria-expanded={menu?.id === m.id && menu.kind !== "react"}
                        onClick={() => toggle(m.id, "menu")}
                      >
                        <svg viewBox="0 0 16 16" width="16" height="16" aria-hidden="true" focusable="false">
                          <path d="m4 6 4 4 4-4" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" />
                        </svg>
                      </button>
                    </span>
                  )}
                  {menu?.id === m.id && actionable && (
                    <MessageMenu
                      key={menu.kind}
                      kind={menu.kind}
                      mine={item.mine}
                      onClose={() => act.setMenu(null)}
                      onReply={can.reply ? () => act.reply(m) : undefined}
                      onReact={can.react ? (emoji) => act.react(m, emoji) : undefined}
                      onKeep={can.keep && keepable(m) ? () => act.keep(m) : undefined}
                      onReport={!item.mine && can.report ? () => act.report(m) : undefined}
                      onDelete={item.mine && can.remove ? () => act.remove(m.id) : undefined}
                    />
                  )}
                </div>
                {!plain && reactions?.[m.id] && (
                  <Reactions
                    conversationId={m.conversationId}
                    target={targetKey(m)}
                    reactions={Object.values(reactions[m.id]!)}
                    currentUserId={currentUserId}
                    onRemove={() => act.react(m, null)}
                  />
                )}
                {!plain && <MessageNote conversationId={m.conversationId} message={m} />}
                {stray.includes(m.clientMessageId) && <span className="msg-note msg-note--warn">Not end-to-end encrypted</span>}
                {m.clientMessageId === legacyEnd && (
                  <p className="thread__legacy">Messages above were sent before encryption</p>
                )}
                {m.deliveryStatus === "failed" && (
                  <p className="msg-failed" role="alert">
                    <span>{m.error || "Not sent."}</span>
                    {can.retry && (
                      <button type="button" className="link-button" onClick={() => act.retry(m.clientMessageId)}>
                        Retry
                      </button>
                    )}
                  </p>
                )}
              </Fragment>
              );
            })}
            {seen && <p className="msg-seen">{seen}</p>}
          </li>
        );
}, sameGroup);
