"use client";

import { chatName, ownName } from "@/lib/messaging/look";
import { motion, useReducedMotion } from "motion/react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useRef, useState, type PointerEvent } from "react";

import { StatusTick } from "@/app/app/c/[conversationId]/MessageList";
import { ChatPreferenceItems } from "@/components/app/ChatPreferenceItems";
import { PreviewText } from "@/components/app/MessageText";
import { NewGroupDialog } from "@/components/app/Groups";
import { Avatar } from "@/components/ui/Avatar";
import { Popover } from "@/components/ui/Popover";
import { SkeletonAvatar, SkeletonText } from "@/components/ui/Skeleton";
import { draftKey, useDraft } from "@/lib/drafts";
import type { Conversation } from "@/lib/messaging/flows";
import { chatList, lastMessageTick } from "@/lib/messaging/state";
import { buzz } from "@/lib/sounds";
import { useMessaging } from "@/lib/messaging/useMessaging";
import { formatFullTimestamp, formatRelativeTime } from "@/lib/time";

const TICK_MS = 60_000;
const HOLD_MS = 450;
const ROW_SPRING = { type: "spring", stiffness: 520, damping: 42 } as const;

/**
 * Sidebar list of the signed-in user's conversations: pinned, then newest.
 * Incoming requests live on their own screen; declined conversations are hidden.
 */
export function ConversationList({ onStartSearch }: { onStartSearch: () => void }) {
  const {
    conversations,
    conversationsLoading,
    conversationsError,
    currentUserId,
    refreshConversations,
    typing,
    peerAcks,
  } = useMessaging();
  const [unreadOnly, setUnreadOnly] = useState(false);
  const [newGroup, setNewGroup] = useState(false);
  const pathname = usePathname();
  const now = useNow(TICK_MS);

  const chats = chatList(conversations, currentUserId);

  if (chats.length === 0) {
    if (conversationsError) {
      return (
        <div className="conv-list__state" role="alert">
          <p className="empty">Could not load conversations.</p>
          <button type="button" className="btn btn--ghost btn--sm" onClick={() => void refreshConversations()}>
            Try again
          </button>
        </div>
      );
    }
    if (conversationsLoading) {
      return <ConversationListSkeleton />;
    }
    return (
      <div className="conv-list__state">
        <p className="empty">No conversations yet.</p>
        <button type="button" className="btn btn--ghost btn--sm" onClick={onStartSearch}>
          Find people to message
        </button>
      </div>
    );
  }

  const renderRow = (c: Conversation) => (
    <ConversationRow
      key={c.id}
      conversation={c}
      currentUserId={currentUserId}
      active={pathname === `/app/c/${c.id}`}
      now={now}
      typing={typing[c.id] ?? false}
      tick={lastMessageTick(c, peerAcks[c.id], currentUserId)}
    />
  );

  return (
    <div className="conv-list">
      {conversationsError && (
        <p className="conv-list__notice" role="status">
          Could not refresh.{" "}
          <button type="button" className="conv-list__retry" onClick={() => void refreshConversations()}>
            Retry
          </button>
        </p>
      )}
      <section aria-labelledby="conv-chats-heading">
        <h2 id="conv-chats-heading" className="sr-only">
          Chats
        </h2>
        <div className="conv-list__filter" role="group" aria-label="Show">
          {([false, true] as const).map((only) => (
            <button key={String(only)} type="button" aria-pressed={unreadOnly === only} onClick={() => setUnreadOnly(only)}>
              {only ? "Unread" : "All"}
            </button>
          ))}
          <button type="button" className="conv-list__new" aria-haspopup="dialog" onClick={() => setNewGroup(true)}>
            New group
          </button>
        </div>
        {newGroup && <NewGroupDialog onClose={() => setNewGroup(false)} />}
        <ul className="conv-list__items">{chatList(chats, currentUserId, unreadOnly).map(renderRow)}</ul>
        {unreadOnly && !chats.some((c) => c.unreadCount > 0) && <p className="empty">No unread chats.</p>}
      </section>
    </div>
  );
}

function ConversationRow({
  conversation: c,
  currentUserId,
  active,
  now,
  typing,
  tick,
}: {
  conversation: Conversation;
  currentUserId: string | null;
  active: boolean;
  now: Date;
  typing: boolean;
  tick: ReturnType<typeof lastMessageTick>;
}) {
  const named = Boolean(c.nickname || c.peer.displayName?.trim() || c.group);
  const name = named || !c.peer.username ? chatName(c) : `@${c.peer.username}`;
  const unread = c.unreadCount;
  const preview = previewText(c, currentUserId);
  const time = c.lastMessage?.createdAt ?? c.updatedAt;
  const reduceMotion = useReducedMotion();
  const stored = useDraft(currentUserId ? draftKey(currentUserId, c.id) : "");
  const draft = c.tempOn ? "" : stored;
  const [menu, setMenu] = useState(false);

  // Press and hold on touch. Right-click and the menu key arrive as contextmenu.
  const press = useRef<{ x: number; y: number; timer: number } | null>(null);
  const held = useRef(false);
  const release = () => window.clearTimeout(press.current?.timer);
  const hold = {
    onPointerDown(e: PointerEvent) {
      held.current = false;
      if (e.pointerType !== "touch") return;
      release();
      press.current = {
        x: e.clientX,
        y: e.clientY,
        timer: window.setTimeout(() => {
          held.current = true;
          buzz();
          setMenu(true);
        }, HOLD_MS),
      };
    },
    onPointerMove(e: PointerEvent) {
      const p = press.current;
      if (p && Math.hypot(e.clientX - p.x, e.clientY - p.y) > 10) release();
    },
    onPointerUp: release,
    onPointerCancel: release,
  };

  return (
    // A chat that gets a new message glides to the top instead of jumping.
    <motion.li layout={reduceMotion ? false : "position"} transition={ROW_SPRING}>
      <Link
        href={`/app/c/${c.id}`}
        className={`conv-row${active ? " conv-row--active" : ""}${unread > 0 ? " conv-row--unread" : ""}`}
        aria-current={active ? "page" : undefined}
        {...hold}
        onClick={(e) => {
          // Letting go after a hold must not open the chat.
          if (held.current) e.preventDefault();
          held.current = false;
        }}
        onContextMenu={(e) => {
          e.preventDefault();
          setMenu(true);
        }}
      >
        <Avatar src={c.peer.avatarUrl} alt={ownName(c.peer)} size="md" />
        <span className="conv-row__body">
          <span className="conv-row__top">
            <span className="conv-row__name">
              {name}
              {named && c.peer.username && <span className="conv-row__username"> @{c.peer.username}</span>}
            </span>
            {c.pinned && <RowIcon label="Pinned" path="M6 2h4l-.5 4 2.5 3H4l2.5-3L6 2ZM8 9v5" />}
            {c.muted && <RowIcon label="Muted" path="M3 6v4h2.5L9 13V3L5.5 6H3Zm8 .5 3 3m0-3-3 3" />}
            {/* Server and client clocks can differ by a minute at render time. */}
            <time
              className="conv-row__time"
              dateTime={time}
              title={formatFullTimestamp(time)}
              suppressHydrationWarning
            >
              {formatRelativeTime(time, now)}
            </time>
          </span>
          <span className="conv-row__bottom">
            {tick && !typing && !draft && <StatusTick status={tick} />}
            <span className="conv-row__preview">
              {typing ? (
                "typing…"
              ) : draft ? (
                <>
                  <span className="conv-row__draft">Draft:</span> {draft}
                </>
              ) : c.lastMessage?.temporary && c.lastMessage.senderId !== currentUserId ? (
                // Shown here it would be read without counting as seen.
                "Temp message"
              ) : c.lastMessage ? (
                <PreviewText
                  conversationId={c.id}
                  message={c.lastMessage}
                  prefix={currentUserId !== null && c.lastMessage.senderId === currentUserId ? "You: " : ""}
                />
              ) : (
                preview
              )}
            </span>
            {unread > 0 && (
              <span className="conv-row__badge">
                {unread > 99 ? "99+" : unread}
                <span className="sr-only"> unread</span>
              </span>
            )}
          </span>
        </span>
      </Link>
      {menu && (
        <Popover label={`Options for ${name}`} className="conv-row__menu" onClose={() => setMenu(false)}>
          <ChatPreferenceItems conversation={c} onDone={() => setMenu(false)} />
        </Popover>
      )}
    </motion.li>
  );
}

function RowIcon({ label, path }: { label: string; path: string }) {
  return (
    <span className="conv-row__icon" title={label}>
      <svg viewBox="0 0 16 16" width="13" height="13" aria-hidden="true" focusable="false">
        <path d={path} fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round" />
      </svg>
      <span className="sr-only">{label}</span>
    </span>
  );
}

/** Preview when there is no last message to decrypt. */
function previewText(c: Conversation, currentUserId: string | null): string {
  if (c.group?.state === "invited") return "Invitation to join";
  if (c.status === "pending") {
    return c.initiatedBy === currentUserId ? "Request sent" : "Wants to message you";
  }
  return "No messages yet";
}

function ConversationListSkeleton() {
  return (
    <ul className="conv-list__items" aria-busy="true" aria-label="Loading conversations">
      {[0, 1, 2, 3, 4, 5, 6, 7].map((i) => (
        <li key={i} className="conv-row conv-row--skeleton">
          <SkeletonAvatar size="md" />
          <span className="conv-row__body">
            <SkeletonText className="conv-skel__name" />
            <SkeletonText className="conv-skel__preview" />
          </span>
        </li>
      ))}
    </ul>
  );
}

/** Current time, refreshed every `intervalMs`, so relative timestamps stay current. */
function useNow(intervalMs: number): Date {
  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    const id = window.setInterval(() => setNow(new Date()), intervalMs);
    return () => window.clearInterval(id);
  }, [intervalMs]);
  return now;
}
