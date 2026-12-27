"use client";

import { useEffect, useState } from "react";

import { getChatNoticesAction } from "@/app/app/messages/actions";

import type { ChatNotice } from "./flows";
import { useMessaging } from "./useMessaging";

/** Adds notices to a list, oldest first. One that was updated keeps its newest version. */
export function mergeNotices(current: ChatNotice[], incoming: ChatNotice[]): ChatNotice[] {
  const byId = new Map(current.map((n) => [n.id, n]));
  for (const n of incoming) {
    const known = byId.get(n.id);
    if (!known || Date.parse(n.createdAt) >= Date.parse(known.createdAt)) byId.set(n.id, n);
  }
  return [...byId.values()].sort((x, y) => Date.parse(x.createdAt) - Date.parse(y.createdAt));
}

const NONE: ChatNotice[] = [];

/** "Ana changed the theme" lines for one chat: a snapshot on each connection, then live updates. */
export function useChatNotices(conversationId: string): ChatNotice[] {
  const { subscribe, connectionState } = useMessaging();
  const connected = connectionState === "CONNECTED";
  const [stored, setStored] = useState({ chat: conversationId, notices: NONE });

  useEffect(() => {
    let gone = false;
    const add = (incoming: ChatNotice[]) =>
      setStored((s) => ({
        chat: conversationId,
        notices: mergeNotices(s.chat === conversationId ? s.notices : NONE, incoming),
      }));
    const unsubscribe = subscribe("chat.notice", (p) => {
      if (p.conversationId === conversationId) add([p.notice]);
    });
    void getChatNoticesAction(conversationId)
      .catch(() => null)
      .then((res) => {
        if (!gone && res?.ok) add(res.notices);
      });
    return () => {
      gone = true;
      unsubscribe();
    };
  }, [conversationId, connected, subscribe]);

  return stored.chat === conversationId ? stored.notices : NONE;
}
