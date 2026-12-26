import { useRef, useState, type TouchEvent } from "react";

import { buzz } from "@/lib/sounds";

const HINT_PX = 24;
const TRIGGER_PX = 80;
const SLOP_PX = 10;
// A finger that rests first is holding a message, not pulling.
const HOLD_MS = 300;

/**
 * Touch only: dragging up past the newest message, then letting go, calls
 * `onPull`. Only a drag that starts at the very bottom counts, so scrolling
 * never does. The scroller is column-reverse, so the bottom is scrollTop 0.
 */
export function usePullUp(enabled: boolean, onPull: () => void) {
  const start = useRef<{ x: number; y: number; at: number; moved: boolean } | null>(null);
  const [stage, setStage] = useState<"pull" | "release" | null>(null);
  const current = useRef(stage);

  const show = (next: "pull" | "release" | null) => {
    if (next === "release" && current.current !== "release") buzz();
    current.current = next;
    setStage(next);
  };
  const cancel = () => {
    start.current = null;
    show(null);
  };

  return {
    stage,
    handlers: {
      onTouchStart(e: TouchEvent<HTMLElement>) {
        cancel();
        const t = e.touches[0];
        if (enabled && t && e.touches.length === 1 && Math.abs(e.currentTarget.scrollTop) < 2) {
          start.current = { x: t.clientX, y: t.clientY, at: Date.now(), moved: false };
        }
      },
      onTouchMove(e: TouchEvent<HTMLElement>) {
        const from = start.current;
        const t = e.touches[0];
        if (!from || !t) return;
        const up = from.y - t.clientY;
        const side = Math.abs(t.clientX - from.x);
        // Scrolling back, a sideways swipe or a second finger ends it for good.
        if (e.touches.length > 1 || up < -SLOP_PX || (side > SLOP_PX && side > Math.abs(up))) return cancel();
        if (!from.moved && (Math.abs(up) > SLOP_PX || side > SLOP_PX)) {
          if (Date.now() - from.at > HOLD_MS) return cancel();
          from.moved = true;
        }
        show(up >= TRIGGER_PX ? "release" : up >= HINT_PX ? "pull" : null);
      },
      onTouchEnd() {
        const armed = current.current === "release";
        cancel();
        if (armed) onPull();
      },
      onTouchCancel: cancel,
    },
  };
}
