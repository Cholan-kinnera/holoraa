"use client";

import { useState } from "react";

import type { Conversation } from "@/lib/messaging/flows";
import { useMessaging } from "@/lib/messaging/useMessaging";

/** The Pin and Mute entries of a chat's menu. */
export function ChatPreferenceItems({ conversation: c, onDone }: { conversation: Conversation; onDone: () => void }) {
  const { setPreferences } = useMessaging();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const pinned = !!c.pinned;
  const muted = !!c.muted;

  const save = async (next: { pinned?: boolean; muted?: boolean }) => {
    setBusy(true);
    const res = await setPreferences(c.id, next);
    setBusy(false);
    if (res.ok) onDone();
    else setError(res.error ?? "Couldn't save that. Try again.");
  };

  return (
    <>
      <button type="button" disabled={busy} onClick={() => void save({ pinned: !pinned })}>
        {pinned ? "Unpin chat" : "Pin chat"}
      </button>
      <button type="button" disabled={busy} onClick={() => void save({ muted: !muted })}>
        {muted ? "Unmute" : "Mute"}
      </button>
      {error && (
        <p className="popover__error" role="alert">
          {error}
        </p>
      )}
    </>
  );
}
