"use client";

import { useEffect, useRef, useState } from "react";

import { playSound, unlockSounds } from "@/lib/sounds";

import type { Conversation } from "./flows";
import type { UseRealtimeSocketReturn } from "./useRealtimeSocket";

/** Sounds for incoming messages, and the unread count in the browser tab. Muted chats get neither. */
export function useMessageAlerts(
  subscribe: UseRealtimeSocketReturn["subscribe"],
  userId: string,
  activeConversationId: string | null,
  conversations: Conversation[],
) {
  const unread = conversations.reduce((sum, c) => sum + (c.muted ? 0 : c.unreadCount), 0);
  const muted = useRef(new Set<string>());
  useEffect(() => {
    muted.current = new Set(conversations.filter((c) => c.muted).map((c) => c.id));
  }, [conversations]);
  const active = useRef(activeConversationId);
  useEffect(() => {
    active.current = activeConversationId;
  }, [activeConversationId]);
  // The open chat's messages are marked read at once, so count the ones that
  // arrive while the tab is in the background here.
  const [missed, setMissed] = useState(0);

  useEffect(() => {
    const seen = () => !document.hidden && setMissed(0);
    window.addEventListener("pointerdown", unlockSounds);
    window.addEventListener("keydown", unlockSounds);
    document.addEventListener("visibilitychange", seen);
    const unsubscribe = subscribe("message.created", (p) => {
      if (p.senderId === userId || muted.current.has(p.conversationId)) return;
      const open = active.current === p.conversationId;
      playSound(open && !document.hidden ? "received" : "elsewhere");
      if (open && document.hidden) setMissed((n) => n + 1);
    });
    return () => {
      window.removeEventListener("pointerdown", unlockSounds);
      window.removeEventListener("keydown", unlockSounds);
      document.removeEventListener("visibilitychange", seen);
      unsubscribe();
    };
  }, [subscribe, userId]);

  useEffect(() => {
    const total = unread + missed;
    const apply = () => {
      const base = document.title.replace(/^\(\d+\+?\) /, "");
      const title = total > 0 ? `(${total > 99 ? "99+" : total}) ${base}` : base;
      if (document.title !== title) document.title = title;
    };
    apply();
    // The page title changes on navigation; put the count back.
    const observer = new MutationObserver(apply);
    observer.observe(document.head, { childList: true, subtree: true, characterData: true });
    return () => observer.disconnect();
  }, [unread, missed]);
}
