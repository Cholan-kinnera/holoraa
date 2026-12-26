// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { useChatFeel } from "./useChatFeel";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

type Result = { ok: boolean; message?: string };
const server = vi.hoisted(() => ({ calls: [] as ((r: { ok: boolean; message?: string }) => void)[] }));

vi.mock("@/app/app/messages/actions", () => {
  const call = () => new Promise<Result>((resolve) => server.calls.push(resolve));
  return { getReactionsAction: vi.fn(), putReactionAction: vi.fn(call), deleteReactionAction: vi.fn(call) };
});
vi.mock("@/lib/e2e/client", () => ({ encryptForConversation: vi.fn(async () => "sealed"), forget: vi.fn() }));

const MESSAGE = { id: "m1", senderId: "bob", clientMessageId: "c1" };

describe("optimistic reactions", () => {
  let root: Root;
  let feel: ReturnType<typeof useChatFeel>;
  let emit: (payload: unknown) => void;
  const subscribe = ((type: string, handler: (p: unknown) => void) => {
    if (type === "reaction.updated") emit = handler;
    return () => {};
  }) as unknown as Parameters<typeof useChatFeel>[0];
  const sendAway = () => true;

  function Probe() {
    feel = useChatFeel(subscribe, sendAway, "me");
    return null;
  }

  beforeEach(() => {
    server.calls.length = 0;
    root = createRoot(document.createElement("div"));
    act(() => root.render(<Probe />));
  });
  afterEach(() => act(() => root.unmount()));

  const mine = () => feel.reactions.c?.m1?.me?.emoji;
  const react = (emoji: string | null) => {
    let done!: Promise<Result>;
    act(() => void (done = feel.react("c", "bob", MESSAGE, emoji)));
    return done;
  };
  const answer = async (i: number, result: Result) => {
    await act(async () => {
      await vi.waitFor(() => expect(server.calls.length).toBeGreaterThan(i));
      server.calls[i]!(result);
    });
  };
  const echo = (clientReactionId: string | null) =>
    act(() => emit({ conversationId: "c", messageId: "m1", userId: "me", clientReactionId, content: clientReactionId && "sealed" }));

  it("shows before the server answers and keeps it through the echo", async () => {
    const done = react("👍");
    expect(mine()).toBe("👍");
    await answer(0, { ok: true });
    await done;
    echo(feel.reactions.c!.m1!.me!.clientReactionId);
    expect(mine()).toBe("👍");
  });

  it("ignores a slow answer once a later change from another device has arrived", async () => {
    const done = react("👍");
    echo(feel.reactions.c!.m1!.me!.clientReactionId);
    echo("other-device");
    await answer(0, { ok: true });
    await done;
    expect(feel.reactions.c!.m1!.me!.clientReactionId).toBe("other-device");
  });

  it("is taken back with the error when the request fails", async () => {
    const done = react("👍");
    await answer(0, { ok: false, message: "No." });
    expect(await done).toEqual({ ok: false, message: "No." });
    expect(mine()).toBeUndefined();
  });

  it("does not let an older failure overwrite a newer choice", async () => {
    const first = react("👍");
    const second = react("😂");
    await answer(0, { ok: false, message: "No." });
    expect(await first).toEqual({ ok: true }); // superseded: nothing to report
    expect(mine()).toBe("😂");
    await answer(1, { ok: true });
    await second;
    expect(mine()).toBe("😂");
  });

  it("does not let an older echo overwrite a newer choice", async () => {
    const first = react("👍");
    const older = feel.reactions.c!.m1!.me!.clientReactionId;
    const second = react(null);
    expect(mine()).toBeUndefined();
    await answer(0, { ok: true });
    await answer(1, { ok: true });
    await Promise.all([first, second]);
    echo(older);
    expect(feel.reactions.c?.m1?.me).toBeUndefined();
    echo(null);
    expect(feel.reactions.c?.m1?.me).toBeUndefined();
  });

  it("goes back to the last one that worked when the newer one fails", async () => {
    const first = react("👍");
    const second = react("😂");
    await answer(0, { ok: true });
    await answer(1, { ok: false, message: "No." });
    await Promise.all([first, second]);
    expect(mine()).toBe("👍");
  });
});
