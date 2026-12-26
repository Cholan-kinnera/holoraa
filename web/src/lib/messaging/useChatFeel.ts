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
  // By conversation. The ref is current at once; the state is for rendering.
  const [reactions, setReactions] = useState<Record<string, ReactionsByMessage>>({});
  const stored = useRef<Record<string, ReactionsByMessage>>({});
  // Events that arrive while a list is loading, to replay over its older answer.
  const loading = useRef(new Set<ReactionUpdatedPayload[]>());
  const timers = useRef(new Map<string, number>());
  const openChat = useRef<string | null>(null);

  const stopTyping = useCallback((conversationId: string) => {
    window.clearTimeout(timers.current.get(conversationId));
    timers.current.delete(conversationId);
    setTyping((t) => (t[conversationId] ? { ...t, [conversationId]: false } : t));
  }, []);

  const storeReactions = useCallback((conversationId: string, next: ReactionsByMessage) => {
    forgetGone(stored.current[conversationId] ?? {}, next);
    stored.current = { ...stored.current, [conversationId]: next };
    setReactions(stored.current);
  }, []);

  const loadReactions = useCallback(
    async (conversationId: string) => {
      openChat.current = conversationId;
      const since: ReactionUpdatedPayload[] = [];
      loading.current.add(since);
      const res = await getReactionsAction(conversationId).catch(() => null);
      loading.current.delete(since);
      if (!res?.ok) return;
      let next: ReactionsByMessage = {};
      for (const r of res.reactions) (next[r.messageId] ??= {})[r.userId] = r;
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

  /** Adds, changes or (with null) removes my reaction. The screen updates from the server's event. */
  const react = useCallback(
    async (conversationId: string, peerId: string, message: { id: string; senderId: string; clientMessageId: string }, emoji: string | null) => {
      try {
        if (emoji === null) return await deleteReactionAction(conversationId, message.id);
        const id = generateUuid();
        const content = await encryptForConversation(conversationId, peerId, id, encodeReaction(targetKey(message), emoji));
        return await putReactionAction(conversationId, message.id, id, content);
      } catch {
        return { ok: false as const, message: "Couldn’t react. Try again." };
      }
    },
    [],
  );

  return useMemo(() => ({ presence, typing, reactions, loadReactions, react }), [presence, typing, reactions, loadReactions, react]);
}
