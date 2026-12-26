// @vitest-environment jsdom
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vitest";

const A = "11111111-1111-4111-8111-111111111111";
const B = "22222222-2222-4222-8222-222222222222";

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

  it("says it left the chat that was reloaded", async () => {
    const sent = await framesAfter({ type: "reload", name: `https://x.test/app/c/${A}` }, [A]);
    expect(sent).toEqual([`chat.enter ${A}`, `chat.leave ${A}`, `chat.enter ${A}`]);
  });

  it("never does for a chat opened after reloading something else", async () => {
    const list = await framesAfter({ type: "reload", name: "https://x.test/app" }, [null, A]);
    expect(list).toEqual([`chat.enter ${A}`]);
    const other = await framesAfter({ type: "reload", name: `https://x.test/app/c/${A}` }, [B]);
    expect(other).toEqual([`chat.enter ${B}`]);
  });
});
