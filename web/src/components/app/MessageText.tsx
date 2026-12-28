"use client";

import { createContext, useContext } from "react";

import { FileBody } from "@/components/app/FileBody";
import type { MessageRef } from "@/lib/e2e/client";
import { useDecrypted } from "@/lib/e2e/useDecrypted";
import { parseBody, targetKey } from "@/lib/messaging/reply";

/** A message body, decrypted in this browser. `files` shows a photo or voice note itself, not just its name. */
export function MessageText({
  conversationId,
  message,
  files = false,
}: {
  conversationId: string;
  message: MessageRef & { temporary?: boolean; isOptimistic?: boolean };
  files?: boolean;
}) {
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
  const { text, file } = parseBody(d.text);
  // Until it is sent, this tab has the only copy.
  if (file && files) return <FileBody id={message.clientMessageId} file={file} temporary={!!message.temporary && !message.isOptimistic} />;
  return <>{text}</>;
}

/** A small note under a bubble from a device the chat doesn't list. */
export function MessageNote({ conversationId, message }: { conversationId: string; message: MessageRef }) {
  const d = useDecrypted(conversationId, message);
  if (d?.kind === "text" && !d.verified) {
    return <span className="msg-note msg-note--warn">From a device this chat doesn&apos;t list. Check the security code.</span>;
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
  if (d === null) return <span className="skeleton" aria-hidden="true" />;
  const body =
    d.kind === "unavailable" ? "Encrypted message" : parseBody(d.text).text.replace(/\s+/g, " ").trim();
  return <>{prefix + body}</>;
}

/** Scrolls the thread to a message and marks it for a moment. */
function showMessage(from: Element, id: string) {
  const row = from.closest(".thread__list")?.querySelector(`[data-message="${CSS.escape(id)}"]`);
  if (!row) return;
  const reduce = window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
  row.scrollIntoView({ block: "center", behavior: reduce ? "auto" : "smooth" });
  row.classList.add("msg-row--flash");
  window.setTimeout(() => row.classList.remove("msg-row--flash"), 1500);
}

/** The messages loaded in the open chat, where a reply finds what it quotes. */
export const LoadedMessages = createContext<{
  messages: MessageRef[];
  me: string | null;
  peerName: string;
  /** Names by user ID, in a group. */
  senders?: ReadonlyMap<string, string>;
}>({
  messages: [],
  me: null,
  peerName: "",
});

/** The quoted message above a reply. */
export function ReplyQuote({ conversationId, message }: { conversationId: string; message: MessageRef }) {
  const d = useDecrypted(conversationId, message);
  const replyTo = d?.kind === "text" || d?.kind === "legacy" ? parseBody(d.text).replyTo : null;
  return replyTo ? <Quote conversationId={conversationId} replyTo={replyTo} /> : null;
}

function Quote({ conversationId, replyTo }: { conversationId: string; replyTo: string }) {
  const { messages, me, peerName, senders } = useContext(LoadedMessages);
  const quoted = messages.find((m) => targetKey(m) === replyTo);
  if (!quoted) {
    return (
      <span className="quote msg-quote">
        <span className="quote__text">Earlier or deleted message</span>
      </span>
    );
  }
  const mine = quoted.senderId === me;
  return (
    <button
      type="button"
      className={mine ? "quote quote--me msg-quote" : "quote msg-quote"}
      title="Show the original"
      onClick={(e) => showMessage(e.currentTarget, quoted.id)}
    >
      <span className="quote__name">{mine ? "You" : (senders?.get(quoted.senderId) ?? peerName)}</span>
      <span className="quote__text">
        <MessageText conversationId={conversationId} message={quoted} />
      </span>
    </button>
  );
}
