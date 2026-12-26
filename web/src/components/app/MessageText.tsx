"use client";

import type { MessageRef } from "@/lib/e2e/client";
import { useDecrypted } from "@/lib/e2e/useDecrypted";

/** A message body, decrypted in this browser. */
export function MessageText({ conversationId, message }: { conversationId: string; message: MessageRef }) {
  const d = useDecrypted(conversationId, message);
  if (d === null) {
    return <span className="msg-text msg-text--pending">Decrypting…</span>;
  }
  if (d.kind === "unavailable") {
    return (
      <span className="msg-text msg-text--unavailable">
        {d.reason === "not-for-device"
          ? "Sent before this device was set up."
          : d.reason === "invalid"
            ? "This message couldn't be decrypted."
            : "Encryption isn't ready on this device."}
      </span>
    );
  }
  return <>{d.text}</>;
}

/** A small note under a bubble: sent before encryption, or from a device the chat doesn't list. */
export function MessageNote({ conversationId, message }: { conversationId: string; message: MessageRef }) {
  const d = useDecrypted(conversationId, message);
  if (d?.kind === "legacy") return <span className="msg-note">Sent before encryption</span>;
  if (d?.kind === "text" && !d.verified) {
    return <span className="msg-note msg-note--warn">From a device this chat doesn&apos;t list. Check the safety number.</span>;
  }
  return null;
}

/** One-line preview for the chat list. */
export function PreviewText({
  conversationId,
  message,
  prefix,
}: {
  conversationId: string;
  message: MessageRef;
  prefix: string;
}) {
  const d = useDecrypted(conversationId, message);
  const body =
    d === null ? "…" : d.kind === "unavailable" ? "Encrypted message" : d.text.replace(/\s+/g, " ").trim();
  return <>{prefix + body}</>;
}
