"use client";

import { useEffect } from "react";

import type { UseRealtimeSocketReturn } from "./useRealtimeSocket";

/**
 * Tells the server which chat is on screen, so temp chat knows when someone
 * leaves. Hiding the app is reported separately as "away".
 */
export function useChatRoom(
  subscribe: UseRealtimeSocketReturn["subscribe"],
  sendChat: UseRealtimeSocketReturn["sendChat"],
  conversationId: string | null,
) {
  useEffect(() => {
    if (!conversationId) return;
    const enter = () => void sendChat("chat.enter", conversationId);
    const leave = () => sendChat("chat.leave", conversationId);
    enter();
    const unsubscribe = subscribe("connection.ready", enter);
    // Closing or reloading the tab counts as leaving.
    // Both: browsers don't reliably send from either one alone. If the page is
    // still here shortly after "beforeunload", it didn't unload.
    let stayed = 0;
    const leaving = () => {
      leave();
      stayed = window.setTimeout(enter, 3000);
    };
    window.addEventListener("beforeunload", leaving);
    window.addEventListener("pagehide", leave);
    window.addEventListener("pageshow", enter);
    return () => {
      unsubscribe();
      window.clearTimeout(stayed);
      window.removeEventListener("beforeunload", leaving);
      window.removeEventListener("pagehide", leave);
      window.removeEventListener("pageshow", enter);
      if (leave()) return;
      // Left while offline, for example just after a reload: say so once back,
      // or seen temp messages would outlive the visit.
      const stop = subscribe("connection.ready", () => {
        stop();
        enter();
        leave();
      });
    };
  }, [subscribe, sendChat, conversationId]);
}
