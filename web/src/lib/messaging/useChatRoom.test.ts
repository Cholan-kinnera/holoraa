// @vitest-environment jsdom
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vitest";

const A = "11111111-1111-4111-8111-111111111111";

async function framesAfter(load: { type: string; name: string }, chats: Array<string | null>) {
  vi.resetModules();
  vi.spyOn(performance, "getEntriesByType").mockReturnValue([load as unknown as PerformanceEntry]);
  const { useChatRoom } = await import("./useChatRoom");
  const sent: string[] = [];
  const send = (type: string, id: string) => (sent.push(`${type} ${id}`), true);
  const subscribe = () => () => {};
  function Room({ id }: { id: string | null }) {
    useChatRoom(subscribe, send, id);
    return null;
  }
  const root = createRoot(document.createElement("div"));
  for (const id of chats) await act(async () => root.render(createElement(Room, { id })));
  return sent;
}

vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);

describe("useChatRoom after a reload", () => {
  afterEach(() => vi.restoreAllMocks());

  // A reload is not leaving: what the reader has only just seen must stay.
  it("only says it is in the chat", async () => {
    const sent = await framesAfter({ type: "reload", name: `https://x.test/app/c/${A}` }, [A]);
    expect(sent).toEqual([`chat.enter ${A}`]);
  });

  it("reports a leave that happened while offline once it is back", async () => {
    const { useChatRoom } = await import("./useChatRoom");
    let online = false;
    const sent: string[] = [];
    const ready = new Set<() => void>();
    const send = (type: string) => (online && sent.push(type), online);
    const subscribe = (_: unknown, fn: unknown) => (ready.add(fn as () => void), () => void ready.delete(fn as () => void));
    function Room({ id }: { id: string | null }) {
      useChatRoom(subscribe as never, send, id);
      return null;
    }
    const root = createRoot(document.createElement("div"));
    for (const id of [A, null]) await act(async () => root.render(createElement(Room, { id })));
    online = true;
    for (let i = 0; i < 2; i++) [...ready].forEach((fn) => fn());
    expect(sent).toEqual(["chat.enter", "chat.leave"]);
  });
});
