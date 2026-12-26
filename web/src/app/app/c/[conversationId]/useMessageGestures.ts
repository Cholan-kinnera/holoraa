import { useRef, type PointerEvent } from "react";

import type { UiMessage } from "@/lib/messaging/state";
import { buzz } from "@/lib/sounds";

const HOLD_MS = 450;
const DOUBLE_TAP_MS = 300;
const SWIPE_PX = 56;
const SLOP_PX = 10;

/**
 * Gestures on a bubble. Touch: swipe right to reply, hold for reactions, tap
 * twice for a heart. Mouse: double-click to reply.
 */
export function useMessageGestures({
  onReply,
  onHold,
  onDoubleTap,
}: {
  onReply?: (message: UiMessage) => void;
  onHold?: (message: UiMessage) => void;
  onDoubleTap?: (message: UiMessage) => void;
}) {
  const press = useRef<{ id: string; x: number; y: number; dx: number; timer: number } | null>(null);
  const lastTap = useRef<{ id: string; at: number } | null>(null);

  const pointer = useRef("");

  function end(row: HTMLElement | null) {
    if (press.current) window.clearTimeout(press.current.timer);
    press.current = null;
    if (!row) return;
    row.style.transform = "";
    row.classList.remove("msg-row--swiping", "msg-row--armed");
  }

  return (message: UiMessage) => ({
    onPointerDown(e: PointerEvent<HTMLElement>) {
      pointer.current = e.pointerType;
      if (e.pointerType !== "touch") return;
      end(null);
      const timer = window.setTimeout(() => {
        press.current = null;
        if (onHold) {
          buzz();
          onHold(message);
        }
      }, HOLD_MS);
      press.current = { id: message.id, x: e.clientX, y: e.clientY, dx: 0, timer };
    },
    onDoubleClick() {
      // A double tap also fires this; on touch it already means a heart.
      if (pointer.current === "touch" || !onReply) return;
      window.getSelection()?.removeAllRanges(); // the word the double-click picked up
      onReply(message);
    },
    onPointerMove(e: PointerEvent<HTMLElement>) {
      const p = press.current;
      if (!p || p.id !== message.id) return;
      const dx = e.clientX - p.x;
      const dy = e.clientY - p.y;
      const row = e.currentTarget.parentElement;
      if (Math.abs(dy) > SLOP_PX && Math.abs(dy) > Math.abs(dx)) {
        end(row); // scrolling
        return;
      }
      if (Math.abs(dx) > SLOP_PX) window.clearTimeout(p.timer);
      p.dx = dx;
      if (!onReply || !row || dx <= SLOP_PX) return;
      if (dx >= SWIPE_PX && !row.classList.contains("msg-row--armed")) buzz();
      row.classList.add("msg-row--swiping");
      row.classList.toggle("msg-row--armed", dx >= SWIPE_PX);
      row.style.transform = `translateX(${Math.min(dx, SWIPE_PX + 24)}px)`;
    },
    onPointerUp(e: PointerEvent<HTMLElement>) {
      const p = press.current;
      end(e.currentTarget.parentElement);
      if (!p || p.id !== message.id) return;
      if (p.dx >= SWIPE_PX) {
        onReply?.(message);
      } else if (Math.abs(p.dx) <= SLOP_PX) {
        const now = Date.now();
        if (lastTap.current?.id === message.id && now - lastTap.current.at < DOUBLE_TAP_MS) {
          lastTap.current = null;
          if (onDoubleTap) {
            buzz();
            onDoubleTap(message);
          }
        } else {
          lastTap.current = { id: message.id, at: now };
        }
      }
    },
    onPointerCancel(e: PointerEvent<HTMLElement>) {
      end(e.currentTarget.parentElement);
    },
  });
}
