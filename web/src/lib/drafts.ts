// Unsent message text, kept in this browser only, per user and chat.
import { useSyncExternalStore } from "react";

const PREFIX = "holoraa.draft.";
const MAX_STORED = 8000;
const listeners = new Set<() => void>();

export const draftKey = (userId: string, conversationId: string) => `${PREFIX}${userId}.${conversationId}`;

// Storage can be blocked or full; drafts are then simply not kept.
export function readDraft(key: string): string {
  try {
    return (key && localStorage.getItem(key)) || "";
  } catch {
    return "";
  }
}

/** Blank text removes the draft. */
export function writeDraft(key: string, text: string): void {
  try {
    if (text.trim()) localStorage.setItem(key, text.slice(0, MAX_STORED));
    else localStorage.removeItem(key);
  } catch {}
  listeners.forEach((l) => l());
}

/** On sign-out and account deletion. */
export function clearDrafts(userId: string): void {
  try {
    for (const key of Object.keys(localStorage)) {
      if (key.startsWith(`${PREFIX}${userId}.`)) localStorage.removeItem(key);
    }
  } catch {}
  listeners.forEach((l) => l());
}

/** Drops drafts left by anyone else who used this browser. */
export function clearOtherDrafts(userId: string): void {
  try {
    for (const key of Object.keys(localStorage)) {
      if (key.startsWith(PREFIX) && !key.startsWith(`${PREFIX}${userId}.`)) localStorage.removeItem(key);
    }
  } catch {}
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export const useDraft = (key: string): string =>
  useSyncExternalStore(subscribe, () => readDraft(key), () => "");
