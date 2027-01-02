// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const refresh = vi.fn();
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh }) }));

import { WakeRetry } from "./WakeRetry";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

describe("WakeRetry", () => {
  let host: HTMLDivElement;
  let root: Root;
  beforeEach(() => {
    vi.useFakeTimers();
    refresh.mockClear();
    host = document.createElement("div");
    root = createRoot(host);
  });
  afterEach(() => {
    act(() => root.unmount());
    vi.useRealTimers();
  });

  it("re-asks the server every 4 s, then gives up after 90 s and offers a retry", () => {
    act(() => root.render(<WakeRetry />));
    expect(host.textContent).toContain("Waking Holoraa up");
    act(() => vi.advanceTimersByTime(12_000));
    expect(refresh).toHaveBeenCalledTimes(3);
    act(() => vi.advanceTimersByTime(80_000));
    expect(host.textContent).toContain("cannot be reached");
    const calls = refresh.mock.calls.length;
    act(() => vi.advanceTimersByTime(20_000));
    expect(refresh).toHaveBeenCalledTimes(calls);

    act(() => host.querySelector("button")!.click());
    expect(host.textContent).toContain("Waking Holoraa up");
    act(() => vi.advanceTimersByTime(4_000));
    expect(refresh).toHaveBeenCalledTimes(calls + 1);
  });
});
