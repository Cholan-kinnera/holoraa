// @vitest-environment jsdom
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { describe, expect, it, vi } from "vitest";

import { playSound } from "@/lib/sounds";

import type { Conversation } from "./flows";
import { useMessageAlerts } from "./useMessageAlerts";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
vi.mock("@/lib/sounds", () => ({ playSound: vi.fn(), unlockSounds: vi.fn() }));

describe("useMessageAlerts", () => {
  it("makes no sound and adds nothing to the tab count for a muted chat", () => {
    const handlers: ((p: { senderId: string; conversationId: string }) => void)[] = [];
    const subscribe = ((_: string, handler: (typeof handlers)[number]) => {
      handlers.push(handler);
      return () => {};
    }) as unknown as Parameters<typeof useMessageAlerts>[0];
    const conversations = [
      { id: "loud", unreadCount: 2 },
      { id: "quiet", unreadCount: 7, muted: true },
    ] as Conversation[];
    function Probe() {
      useMessageAlerts(subscribe, "me", null, conversations);
      return null;
    }
    document.title = "Holoraa";
    const root = createRoot(document.createElement("div"));
    act(() => root.render(createElement(Probe)));
    expect(document.title).toBe("(2) Holoraa");

    act(() => handlers[0]!({ senderId: "them", conversationId: "quiet" }));
    expect(playSound).not.toHaveBeenCalled();
    act(() => handlers[0]!({ senderId: "them", conversationId: "loud" }));
    expect(playSound).toHaveBeenCalledWith("elsewhere");
    act(() => root.unmount());
  });
});
