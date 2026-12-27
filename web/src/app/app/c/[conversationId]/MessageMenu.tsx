"use client";

import { useState } from "react";

import { EmojiGrid } from "@/components/ui/EmojiGrid";
import { Popover } from "@/components/ui/Popover";
import { REACTIONS } from "@/lib/messaging/useChatFeel";

/** "react" is the emoji bar alone, "menu" the actions alone, "all" both (hold, right-click, Enter). */
export type MenuKind = "react" | "menu" | "all";

const GAP = 4;

/**
 * Floats the menu by its bubble, inside the visible thread, so nothing in the
 * thread moves. The emoji bar prefers to sit above, the menu below.
 */
function place(el: HTMLDivElement, mine: boolean, preferAbove: boolean) {
  const row = el.closest<HTMLElement>(".msg-row");
  const bubble = row?.querySelector(":scope > .msg");
  if (!row || !bubble) return;
  // ponytail: placed on open only; a resize while open is not followed.
  const pane = (row.closest(".thread__scroll") ?? document.documentElement).getBoundingClientRect();
  el.style.maxHeight = pane.height ? `${pane.height - 2 * GAP}px` : "";
  const at = bubble.getBoundingClientRect();
  const origin = row.getBoundingClientRect();
  const { offsetWidth: width, offsetHeight: height } = el;
  const above = at.top - height - GAP;
  const below = at.bottom + GAP;
  const fitsAbove = above >= pane.top;
  const fitsBelow = below + height <= pane.bottom;
  const wanted = preferAbove ? (fitsAbove || !fitsBelow ? above : below) : fitsBelow || !fitsAbove ? below : above;
  const clamp = (v: number, min: number, max: number) => Math.max(min, Math.min(v, max));
  const top = clamp(wanted, pane.top + GAP, pane.bottom - height - GAP);
  const left = clamp(mine ? at.right - width : at.left, pane.left + GAP, pane.right - width - GAP);
  el.style.top = `${top - origin.top}px`;
  el.style.left = `${left - origin.left}px`;
  el.style.bottom = "auto";
}

/** What can be done with one message: react, reply, copy, and delete my own. */
export function MessageMenu({
  kind,
  mine,
  onClose,
  onReply,
  onReact,
  onKeep,
  onReport,
  onDelete,
}: {
  kind: MenuKind;
  mine: boolean;
  onClose: () => void;
  onReply?: () => void;
  onReact?: (emoji: string) => void;
  /** Keeps it in Our Holorie. */
  onKeep?: () => void;
  onReport?: () => void;
  /** Deletes for everyone; asked for twice. */
  onDelete?: () => Promise<{ ok: boolean; error?: string }>;
}) {
  const [confirming, setConfirming] = useState(false);
  // Choosing from every emoji instead of the usual few.
  const [all, setAll] = useState(false);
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
    <Popover
      label={kind === "react" ? "Reactions" : "Message options"}
      className={all ? "msg-float msg-emoji" : kind === "react" ? "msg-float msg-bar" : "msg-float msg-menu"}
      onClose={onClose}
      onPlace={(el) => place(el, mine, kind === "react")}
    >
      {all && onReact ? (
        <EmojiGrid onPick={(emoji) => act(() => onReact(emoji))()} />
      ) : confirming ? (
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
          {onReact && kind !== "menu" && (
            <div className="msg-picker" role="group" aria-label="Choose a reaction">
              {REACTIONS.map((emoji) => (
                <button key={emoji} type="button" onClick={act(() => onReact(emoji))}>
                  {emoji}
                </button>
              ))}
              <button type="button" aria-label="More emoji" title="More emoji" onClick={() => setAll(true)}>
                +
              </button>
            </div>
          )}
          {kind !== "react" && onReply && (
            <button type="button" onClick={act(onReply)}>
              Reply
            </button>
          )}
          {kind !== "react" && (
          <button
            type="button"
            onClick={(e) => {
              const row = e.currentTarget.closest(".msg-row");
              void navigator.clipboard?.writeText(row?.querySelector("[data-body]")?.textContent ?? "");
              onClose();
            }}
          >
            Copy
          </button>
          )}
          {kind !== "react" && onKeep && (
            <button type="button" onClick={act(onKeep)}>
              Keep in Our Holorie
            </button>
          )}
          {kind !== "react" && onReport && (
            <button type="button" className="popover__danger" onClick={act(onReport)}>
              Report
            </button>
          )}
          {kind !== "react" && onDelete && (
            <button type="button" className="popover__danger" onClick={() => setConfirming(true)}>
              Delete for everyone
            </button>
          )}
        </>
      )}
    </Popover>
  );
}
