// @vitest-environment jsdom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { describe, expect, it, vi } from "vitest";

import { usePullUp } from "./usePullUp";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

function Pad({ onPull }: { onPull: () => void }) {
  const pull = usePullUp(true, onPull);
  return <div {...pull.handlers}>{pull.stage}</div>;
}

describe("usePullUp", () => {
  const container = document.body.appendChild(document.createElement("div"));
  const onPull = vi.fn();
  act(() => createRoot(container).render(<Pad onPull={onPull} />));
  const pad = container.firstElementChild as HTMLDivElement;

  const touch = (type: string, y: number) => {
    const event = new Event(type, { bubbles: true });
    Object.defineProperty(event, "touches", { value: type === "touchend" ? [] : [{ clientX: 0, clientY: y }] });
    act(() => void pad.dispatchEvent(event));
  };
  const drag = (...ys: number[]) => {
    touch("touchstart", ys[0]!);
    ys.slice(1).forEach((y) => touch("touchmove", y));
    touch("touchend", ys.at(-1)!);
  };

  it("fires only for a long upward drag from the bottom", () => {
    drag(500, 450); // too short
    drag(500, 560, 380); // scrolled back first
    pad.scrollTop = -300;
    drag(500, 380); // not at the bottom
    pad.scrollTop = 0;
    expect(onPull).not.toHaveBeenCalled();

    touch("touchstart", 500);
    touch("touchmove", 400);
    expect(pad.textContent).toBe("release");
    touch("touchend", 400);
    expect(onPull).toHaveBeenCalledOnce();
    expect(pad.textContent).toBe("");
  });
});
