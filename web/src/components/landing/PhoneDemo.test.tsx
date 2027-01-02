// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { DEMO_MAX_LENGTH, DEMO_STEPS, PhoneDemo } from "./PhoneDemo";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let container: HTMLDivElement;
let root: Root;

beforeEach(() => {
  vi.useFakeTimers();
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
  act(() => root.render(<PhoneDemo />));
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
  vi.useRealTimers();
});

function send(text: string) {
  const input = container.querySelector<HTMLInputElement>("#demo-input")!;
  const setValue = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!;
  act(() => {
    setValue.call(input, text);
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
  act(() => container.querySelector("form")!.requestSubmit());
}

function lastStatus(): string | null | undefined {
  const ticks = container.querySelectorAll(".msg-status");
  return ticks[ticks.length - 1]?.getAttribute("aria-label");
}

describe("PhoneDemo", () => {
  it("moves a sent message through sent, delivered and read, then Meera replies", () => {
    send("See you at nine");
    expect(container.textContent).toContain("See you at nine");
    expect(lastStatus()).toBe("Sending");
    expect(container.querySelector('.ph-hint[role="status"] a')?.getAttribute("href")).toBe("#journey");

    act(() => vi.advanceTimersByTime(DEMO_STEPS.sent));
    expect(lastStatus()).toBe("Sent");
    act(() => vi.advanceTimersByTime(DEMO_STEPS.delivered - DEMO_STEPS.sent));
    expect(lastStatus()).toBe("Delivered");
    act(() => vi.advanceTimersByTime(DEMO_STEPS.read - DEMO_STEPS.delivered));
    expect(lastStatus()).toBe("Read");

    act(() => vi.advanceTimersByTime(DEMO_STEPS.typing - DEMO_STEPS.read));
    expect(container.querySelector(".ph-typing")).not.toBeNull();
    act(() => vi.advanceTimersByTime(DEMO_STEPS.reply - DEMO_STEPS.typing));
    expect(container.querySelector(".ph-typing")).toBeNull();
    expect(container.textContent).toContain("Ha, perfect. See you at nine.");
  });

  it("ignores empty input and limits messages to the demo length", () => {
    const before = container.querySelectorAll(".msg").length;
    send("   ");
    expect(container.querySelectorAll(".msg")).toHaveLength(before);

    expect(container.querySelector("#demo-input")?.getAttribute("maxlength")).toBe(String(DEMO_MAX_LENGTH));
    send("x".repeat(DEMO_MAX_LENGTH + 50));
    const msgs = container.querySelectorAll(".msg");
    expect(msgs[msgs.length - 1]?.textContent).toContain("x".repeat(DEMO_MAX_LENGTH));
    expect(msgs[msgs.length - 1]?.textContent).not.toContain("x".repeat(DEMO_MAX_LENGTH + 1));
  });

  it("never calls the network", () => {
    const fetchSpy = vi.spyOn(globalThis, "fetch");
    send("hello");
    act(() => vi.advanceTimersByTime(DEMO_STEPS.reply));
    expect(fetchSpy).not.toHaveBeenCalled();
  });
});
