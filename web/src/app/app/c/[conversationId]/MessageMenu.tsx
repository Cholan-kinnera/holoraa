"use client";

import { useState } from "react";

import { Popover } from "@/components/ui/Popover";
import { REACTIONS } from "@/lib/messaging/useChatFeel";

/** What can be done with one message: react, reply, copy, and delete my own. */
export function MessageMenu({
  onClose,
  onReply,
  onReact,
  onKeep,
  onDelete,
}: {
  onClose: () => void;
  onReply?: () => void;
  onReact?: (emoji: string) => void;
  /** Keeps it in Our Holorie. */
  onKeep?: () => void;
  /** Deletes for everyone; asked for twice. */
  onDelete?: () => Promise<{ ok: boolean; error?: string }>;
}) {
  const [confirming, setConfirming] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const act = (run: () => void) => () => {
    onClose();
    run();
  };
  const remove = async () => {
    setDeleting(true);
    const res = await onDelete!();
    setDeleting(false);
    if (res.ok) onClose();
    else setError(res.error ?? "Couldn't delete this message.");
  };

  return (
    <Popover label="Message options" className="msg-menu" onClose={onClose}>
      {confirming ? (
        <div className="msg-menu__confirm" role="group" aria-label="Delete this message for everyone?">
          <p role="status">{error ?? "Delete for everyone?"}</p>
          <button type="button" className="popover__danger" disabled={deleting} onClick={() => void remove()}>
            {deleting ? "Deleting…" : "Delete"}
          </button>
          <button type="button" autoFocus disabled={deleting} onClick={onClose}>
            Cancel
          </button>
        </div>
      ) : (
        <>
          {onReact && (
            <div className="msg-picker" role="group" aria-label="Choose a reaction">
              {REACTIONS.map((emoji) => (
                <button key={emoji} type="button" onClick={act(() => onReact(emoji))}>
                  {emoji}
                </button>
              ))}
            </div>
          )}
          {onReply && (
            <button type="button" onClick={act(onReply)}>
              Reply
            </button>
          )}
          <button
            type="button"
            onClick={(e) => {
              const row = e.currentTarget.closest(".popover")?.previousElementSibling;
              void navigator.clipboard?.writeText(row?.querySelector("[data-body]")?.textContent ?? "");
              onClose();
            }}
          >
            Copy
          </button>
          {onKeep && (
            <button type="button" onClick={act(onKeep)}>
              Keep in Our Holorie
            </button>
          )}
          {onDelete && (
            <button type="button" className="popover__danger" onClick={() => setConfirming(true)}>
              Delete for everyone
            </button>
          )}
        </>
      )}
    </Popover>
  );
}
