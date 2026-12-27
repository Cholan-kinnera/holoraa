// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { MessageDeliveryStatus, UiMessage } from "@/lib/messaging/state";

import { ENVELOPE_PREFIX } from "@/lib/e2e/envelope";

import { MessageList } from "./MessageList";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const ME = "me";
const BOB = "bob";

let n = 0;
function msg(senderId: string, minute: number, status: MessageDeliveryStatus = "sent"): UiMessage {
  n += 1;
  const at = new Date();
  at.setHours(9, minute, 0, 0);
  return {
    id: `m${n}`,
    conversationId: "c",
    senderId,
    clientMessageId: `c${n}`,
    content: `message ${n}`,
    sequenceNum: n,
    createdAt: at.toISOString(),
    deliveryStatus: status,
  };
}

describe("MessageList", () => {
  let container: HTMLDivElement;
  let root: Root;

  beforeEach(() => {
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
  });

  afterEach(() => {
    act(() => root.unmount());
    container.remove();
  });

  const render = (messages: UiMessage[]) =>
    act(() => root.render(<MessageList messages={messages} currentUserId={ME} />));

  it("puts one divider after old messages and calls out plain text that appears later", async () => {
    const encrypted = { ...msg(BOB, 2), content: `${ENVELOPE_PREFIX}x.y` };
    await render([msg(BOB, 0), msg(BOB, 1), encrypted, msg(BOB, 3)]);

    expect(container.querySelectorAll(".thread__legacy")).toHaveLength(1);
    expect(container.querySelectorAll(".msg-note--warn")).toHaveLength(1);
  });

  it("renders a day separator and groups bubbles by sender", async () => {
    await render([msg(BOB, 0), msg(BOB, 1), msg(ME, 2, "read")]);

    expect(container.querySelector(".day-sep")?.textContent).toBe("Today");
    const groups = container.querySelectorAll(".msg-group");
    expect(groups).toHaveLength(2);
    expect(groups[0]?.querySelectorAll(".msg")).toHaveLength(2);
    expect(groups[1]?.classList.contains("msg-group--mine")).toBe(true);
  });

  it("shows the time in every bubble and the delivery status only in mine", async () => {
    await render([msg(BOB, 0), msg(ME, 1, "read"), msg(ME, 2, "delivered")]);

    const [theirs, mine] = container.querySelectorAll(".msg-group");
    expect(theirs?.querySelector(".msg-status")).toBeNull();
    expect([...mine!.querySelectorAll(".msg-status")].map((s) => s.getAttribute("aria-label"))).toEqual(["Read", "Delivered"]);
    expect(container.querySelectorAll(".msg time[datetime]")).toHaveLength(3);
  });

  it.each([
    ["sending", "Sending"],
    ["sent", "Sent"],
    ["delivered", "Delivered"],
    ["read", "Read"],
  ] as const)("labels the %s tick", async (status, label) => {
    await render([msg(ME, 0, status)]);
    expect(container.querySelector(`.msg-status--${status}`)?.getAttribute("aria-label")).toBe(label);
  });

  it("marks a failed message and offers a retry", async () => {
    const failed = { ...msg(ME, 0, "failed"), error: "You can only send one message until accepted." };
    const onRetry = vi.fn();
    await act(() => root.render(<MessageList messages={[failed]} currentUserId={ME} onRetry={onRetry} />));

    expect(container.querySelector(".msg--failed")?.textContent).toContain("(not sent)");
    expect(container.querySelector(".msg-failed")?.textContent).toContain("only send one message");
    expect(container.querySelector(".msg-status")).toBeNull();
    act(() => container.querySelector<HTMLButtonElement>(".msg-failed button")!.click());
    expect(onRetry).toHaveBeenCalledWith(failed.clientMessageId);
  });

  it("keeps message text as plain text", async () => {
    const m = { ...msg(BOB, 0), content: "<b>hi</b>\nthere" };
    await render([m]);
    const bubble = container.querySelector(".msg");
    expect(bubble?.querySelector("b")).toBeNull();
    expect(bubble?.textContent).toMatch(/^<b>hi<\/b>\nthere \d/);
  });

  it("deletes my own message from its menu, only after I confirm", async () => {
    const mine = msg(ME, 5);
    const theirs = msg(BOB, 6);
    const onDelete = vi.fn().mockResolvedValue({ ok: true });
    act(() => root.render(<MessageList messages={[mine, theirs]} currentUserId={ME} onDelete={onDelete} />));
    const button = (text: string) => [...container.querySelectorAll("button")].find((b) => b.textContent === text);
    const options = container.querySelectorAll<HTMLButtonElement>('button[aria-label="Message options"]');

    // Theirs (the second) can be copied, not deleted.
    act(() => options[1]!.click());
    expect(button("Copy")).toBeDefined();
    expect(button("Delete for everyone")).toBeUndefined();
    act(() => options[1]!.click());

    act(() => options[0]!.click());
    act(() => button("Delete for everyone")!.click());
    expect(onDelete).not.toHaveBeenCalled();
    expect(container.textContent).toContain("Delete for everyone?");

    await act(async () => button("Delete")!.click());
    expect(onDelete).toHaveBeenCalledWith(mine.id);
    expect(container.textContent).not.toContain("Delete for everyone?");
  });

  it.each([
    ["right-click", new MouseEvent("contextmenu", { bubbles: true, cancelable: true })],
    ["Enter", new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true })],
  ])("opens the menu with %s and closes it with Escape, giving focus back", (_, event) => {
    act(() => root.render(<MessageList messages={[msg(BOB, 0)]} currentUserId={ME} onReply={vi.fn()} />));
    const bubble = container.querySelector<HTMLElement>(".msg")!;
    act(() => bubble.focus());
    act(() => void bubble.dispatchEvent(event));
    expect(event.defaultPrevented).toBe(true);
    expect(container.querySelector('[aria-label="Message options"].popover')?.contains(document.activeElement)).toBe(true);

    act(() => void document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape" })));
    expect(container.querySelector(".popover")).toBeNull();
    expect(document.activeElement).toBe(bubble);
  });
});
