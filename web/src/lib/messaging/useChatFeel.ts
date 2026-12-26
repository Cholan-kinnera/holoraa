"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";

import { deleteReactionAction, getReactionsAction, putReactionAction } from "@/app/app/messages/actions";
import { encryptForConversation, forget } from "@/lib/e2e/client";

import type { ReactionUpdatedPayload } from "./realtime-types";
import { encodeReaction, targetKey } from "./reply";
import { generateUuid, type UseRealtimeSocketReturn } from "./useRealtimeSocket";

export const REACTIONS = ["❤️", "👍", "😂", "😮", "😢", "🙏"] as const;

export interface Presence {
  online: boolean;
  /** Has Holoraa open, but not in front. */
  away: boolean;
  lastSeenAt: string | null;
}

export interface Reaction {
  userId: string;
  clientReactionId: string;
  content: string;
  /** Set for a reaction of mine made here: shown as is, nothing to decrypt. */
  emoji?: string;
}

/** Reactions by message ID, then by user ID. */
export type ReactionsByMessage = Record<string, Record<string, Reaction>>;

/** Where this browser keeps a decrypted reaction. The user is part of it, so one person's can't stand in for another's. */
export const reactionRef = (userId: string, clientReactionId: string) => `r:${userId}:${clientReactionId}`;

/** Drops the decrypted copies of reactions that no longer exist. */
function forgetGone(before: ReactionsByMessage, after: ReactionsByMessage) {
  for (const [messageId, byUser] of Object.entries(before)) {
    for (const r of Object.values(byUser)) {
      if (after[messageId]?.[r.userId]?.clientReactionId !== r.clientReactionId) {
        void forget(reactionRef(r.userId, r.clientReactionId));
      }
    }
  }
}

function applyReaction(all: ReactionsByMessage, p: ReactionUpdatedPayload): ReactionsByMessage {
  const onMessage = { ...all[p.messageId] };
  if (p.content && p.clientReactionId) {
    onMessage[p.userId] = { userId: p.userId, clientReactionId: p.clientReactionId, content: p.content };
  } else {
    delete onMessage[p.userId];
  }
  return { ...all, [p.messageId]: onMessage };
}

/** A choice of mine that the server has not answered yet. */
interface Pending {
  conversationId: string;
  messageId: string;
  clientReactionId: string | null;
  emoji: string | null;
}

/** What the screen shows: the server's reactions with my unanswered choices on top. */
function withMine(
  stored: Record<string, ReactionsByMessage>,
  pending: Iterable<Pending>,
  known: Map<string, string>,
  userId: string,
): Record<string, ReactionsByMessage> {
  const view: Record<string, ReactionsByMessage> = {};
  for (const [conversationId, byMessage] of Object.entries(stored)) {
    view[conversationId] = {};
    for (const [messageId, byUser] of Object.entries(byMessage)) {
      const mine = byUser[userId];
      const emoji = mine && known.get(mine.clientReactionId);
      view[conversationId][messageId] = emoji ? { ...byUser, [userId]: { ...mine, emoji } } : byUser;
    }
  }
  for (const p of pending) {
    const byMessage = (view[p.conversationId] ??= {});
    const byUser = { ...byMessage[p.messageId] };
    if (p.emoji && p.clientReactionId) {
      byUser[userId] = { userId, clientReactionId: p.clientReactionId, content: "", emoji: p.emoji };
    } else {
      delete byUser[userId];
    }
    byMessage[p.messageId] = byUser;
  }
  return view;
}

// The server stops "typing" itself after 5 seconds; this covers a lost frame.
const TYPING_TIMEOUT_MS = 7000;

/** Presence, typing and reactions: live state that the message list doesn't need to keep. */
export function useChatFeel(
  subscribe: UseRealtimeSocketReturn["subscribe"],
  sendAway: UseRealtimeSocketReturn["sendAway"],
  userId: string,
) {
  const [presence, setPresence] = useState<Record<string, Presence>>({});
  const [typing, setTyping] = useState<Record<string, boolean>>({});
  // By conversation. The ref is what the server has; the state is what is shown.
  const [reactions, setReactions] = useState<Record<string, ReactionsByMessage>>({});
  const stored = useRef<Record<string, ReactionsByMessage>>({});
  // Events that arrive while a list is loading, to replay over its older answer.
  const loading = useRef(new Set<ReactionUpdatedPayload[]>());
  // My reactions by "conversation:message": the unanswered choice, the queue
  // that keeps requests in order, and the server echoes still to come.
  const pending = useRef(new Map<string, Pending>());
  const queue = useRef(new Map<string, Promise<unknown>>());
  const expected = useRef(new Map<string, (string | null)[]>());
  const known = useRef(new Map<string, string>());
  // My choices whose echo is already on screen.
  const applied = useRef(new Set<string>());
  const timers = useRef(new Map<string, number>());
  const openChat = useRef<string | null>(null);

  const stopTyping = useCallback((conversationId: string) => {
    window.clearTimeout(timers.current.get(conversationId));
    timers.current.delete(conversationId);
    setTyping((t) => (t[conversationId] ? { ...t, [conversationId]: false } : t));
  }, []);

  const publish = useCallback(
    () => setReactions(withMine(stored.current, pending.current.values(), known.current, userId)),
    [userId],
  );

  const storeReactions = useCallback((conversationId: string, next: ReactionsByMessage) => {
    forgetGone(stored.current[conversationId] ?? {}, next);
    stored.current = { ...stored.current, [conversationId]: next };
    publish();
  }, [publish]);

  const loadReactions = useCallback(
    async (conversationId: string) => {
      openChat.current = conversationId;
      const since: ReactionUpdatedPayload[] = [];
      loading.current.add(since);
      const res = await getReactionsAction(conversationId).catch(() => null);
      loading.current.delete(since);
      if (!res?.ok) return;
      let next: ReactionsByMessage = {};
      // Only these fields: an `emoji` sent by the server would skip decryption.
      for (const { messageId, userId, clientReactionId, content } of res.reactions) {
        (next[messageId] ??= {})[userId] = { userId, clientReactionId, content };
      }
      for (const event of since) {
        if (event.conversationId === conversationId) next = applyReaction(next, event);
      }
      // The whole chat is replaced, so reactions removed while away go too.
      storeReactions(conversationId, next);
    },
    [storeReactions],
  );

  useEffect(() => {
    const put = (state: { userId: string; status: string; lastSeenAt: string | null }) =>
      setPresence((all) => {
        const next = { ...all };
        if (state.status === "hidden") delete next[state.userId];
        else next[state.userId] = { online: state.status === "online", away: state.status === "away", lastSeenAt: state.lastSeenAt };
        return next;
      });

    const unsubscribe = [
      // A new connection starts from what the server says now.
      subscribe("connection.ready", (payload) => {
        setPresence({});
        setTyping({});
        expected.current.clear(); // echoes lost with the old connection
        if (document.hidden) sendAway(true);
        for (const state of payload.presence ?? []) put(state);
        if (openChat.current) void loadReactions(openChat.current);
      }),
      subscribe("presence.updated", put),
      subscribe("typing.started", (p) => {
        if (p.userId === userId) return;
        window.clearTimeout(timers.current.get(p.conversationId));
        timers.current.set(p.conversationId, window.setTimeout(() => stopTyping(p.conversationId), TYPING_TIMEOUT_MS));
        setTyping((t) => ({ ...t, [p.conversationId]: true }));
      }),
      subscribe("typing.stopped", (p) => {
        if (p.userId !== userId) stopTyping(p.conversationId);
      }),
      subscribe("message.created", (p) => {
        if (p.senderId !== userId) stopTyping(p.conversationId);
      }),
      subscribe("presence.snapshot", (payload) => {
        setPresence({});
        for (const state of payload.presence) put(state);
      }),
      subscribe("reaction.updated", (p) => {
        if (p.userId === userId) {
          // The echo of a choice I have since replaced must not bring it back.
          const echoes = expected.current.get(`${p.conversationId}:${p.messageId}`);
          const i = echoes?.indexOf(p.clientReactionId) ?? -1;
          if (i >= 0 && echoes!.splice(0, i + 1) && echoes!.length > 0) return;
          if (p.clientReactionId) applied.current.add(p.clientReactionId);
        }
        loading.current.forEach((since) => since.push(p));
        storeReactions(p.conversationId, applyReaction(stored.current[p.conversationId] ?? {}, p));
      }),
      subscribe("message.deleted", (p) => {
        const next = { ...stored.current[p.conversationId] };
        delete next[p.messageId];
        storeReactions(p.conversationId, next);
      }),
    ];
    const onVisibility = () => sendAway(document.hidden);
    document.addEventListener("visibilitychange", onVisibility);
    return () => {
      document.removeEventListener("visibilitychange", onVisibility);
      unsubscribe.forEach((u) => u());
    };
  }, [subscribe, sendAway, userId, stopTyping, loadReactions, storeReactions]);

  /**
   * Adds, changes or (with null) removes my reaction. It shows at once and is
   * taken back if the request fails, unless a newer choice has replaced it.
   */
  const react = useCallback(
    (conversationId: string, peerId: string, message: { id: string; senderId: string; clientMessageId: string }, emoji: string | null) => {
      const key = `${conversationId}:${message.id}`;
      const id = emoji === null ? null : generateUuid();
      const choice: Pending = { conversationId, messageId: message.id, clientReactionId: id, emoji };
      pending.current.set(key, choice);
      if (id && emoji) known.current.set(id, emoji);
      const echoes = expected.current.get(key) ?? [];
      echoes.push(id);
      expected.current.set(key, echoes);
      publish();

      const send = async () => {
        let content: string | null = null;
        let res;
        try {
          if (id === null || emoji === null) {
            res = await deleteReactionAction(conversationId, message.id);
          } else {
            content = await encryptForConversation(conversationId, peerId, id, encodeReaction(targetKey(message), emoji));
            res = await putReactionAction(conversationId, message.id, id, content);
          }
        } catch {
          res = { ok: false as const, message: "Couldn’t react. Try again." };
        }
        const latest = pending.current.get(key) === choice;
        if (latest) pending.current.delete(key);
        if (res.ok) {
          // A slow answer must not undo what arrived after its own echo.
          if (id && applied.current.has(id)) {
            publish();
            return res;
          }
          const event = { conversationId, messageId: message.id, userId, clientReactionId: id, content };
          loading.current.forEach((since) => since.push(event));
          storeReactions(conversationId, applyReaction(stored.current[conversationId] ?? {}, event));
          return res;
        }
        const i = echoes.lastIndexOf(id);
        if (i >= 0) echoes.splice(i, 1);
        publish();
        return latest ? res : { ok: true as const };
      };
      // One at a time per message, so the server ends on the newest choice.
      const result = (queue.current.get(key) ?? Promise.resolve()).then(send);
      queue.current.set(key, result);
      return result;
    },
    [userId, publish, storeReactions],
  );

  return useMemo(() => ({ presence, typing, reactions, loadReactions, react }), [presence, typing, reactions, loadReactions, react]);
}
