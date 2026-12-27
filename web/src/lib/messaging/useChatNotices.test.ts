import { describe, expect, it, vi } from "vitest";

vi.mock("@/app/app/messages/actions", () => ({ getChatNoticesAction: vi.fn() }));
vi.mock("./useMessaging", () => ({ useMessaging: vi.fn() }));

import type { ChatNotice } from "./flows";
import { mergeNotices } from "./useChatNotices";

const notice = (id: string, minute: number, value = "ocean"): ChatNotice => ({
  id,
  userId: "u1",
  kind: "theme",
  value,
  createdAt: new Date(Date.UTC(2026, 11, 27, 10, minute)).toISOString(),
});

describe("mergeNotices", () => {
  it("sorts oldest first and replaces an updated notice", () => {
    const merged = mergeNotices([notice("a", 1), notice("b", 2)], [notice("a", 3, "rose")]);
    expect(merged.map((n) => [n.id, n.value])).toEqual([["b", "ocean"], ["a", "rose"]]);
  });

  it("ignores a snapshot older than the live update", () => {
    expect(mergeNotices([notice("a", 3, "rose")], [notice("a", 1)])[0]!.value).toBe("rose");
  });
});
