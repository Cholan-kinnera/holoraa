"use client";

import { useEffect } from "react";

import type { UseRealtimeSocketReturn } from "./useRealtimeSocket";

// A reloaded page left its chat, but the closing page's "leave" is not reliably
// sent. The new page says it instead, once. Only for reloads: opening a chat
// fresh, say from a notification, must not delete what is waiting there.
let reloaded =
  typeof performance !== "undefined" &&
  (performance.getEntriesByType?.("navigation")[0] as PerformanceNavigationTiming | undefined)?.type === "reload";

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
    const enter = () => {
      if (reloaded && sendChat("chat.enter", conversationId)) {
        reloaded = false;
        sendChat("chat.leave", conversationId); // the server only takes a leave for the chat it has open
      }
      sendChat("chat.enter", conversationId);
    };
    const leave = () => void sendChat("chat.leave", conversationId);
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
      leave();
    };
  }, [subscribe, sendChat, conversationId]);
}
