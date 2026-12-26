"use client";

import { useEffect, useSyncExternalStore } from "react";

import { decode, peek, subscribe, type Decoded, type MessageRef } from "./client";

/** The readable form of a message: decrypted, legacy plain text, or why it can't be shown. Null while decrypting. */
export function useDecrypted(conversationId: string, m: MessageRef): Decoded | null {
  const snapshot = () => peek(m);
  const decoded = useSyncExternalStore(subscribe, snapshot, snapshot);
  const { id, senderId, content, clientMessageId, isOptimistic, temporary } = m;
  useEffect(() => {
    void decode(conversationId, { id, senderId, content, clientMessageId, isOptimistic, temporary });
  }, [conversationId, id, senderId, content, clientMessageId, isOptimistic, temporary]);
  return decoded;
}
