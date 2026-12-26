import { describe, expect, it, vi } from "vitest";

import { requestContext } from "@/lib/auth/server";

import { deletePushAction, putPushAction } from "./actions";

vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("@/lib/auth/server", () => ({
  requestContext: vi.fn(async () => ({ ok: false, message: "reached the server" })),
  readOnlyContext: vi.fn(),
  currentCookieHeader: vi.fn(),
  getSession: vi.fn(),
}));

describe.each([putPushAction, deletePushAction])("%o input validation", (action) => {
  it("refuses anything but an https URL of at most 1024 characters", async () => {
    vi.mocked(requestContext).mockClear();
    const bad = ["", "http://push.example/a", "https://", `https://push.example/${"a".repeat(1024)}`, 7, null];
    for (const endpoint of bad) {
      expect(await action(endpoint as string)).toEqual({ ok: false, message: "Invalid push subscription." });
    }
    expect(requestContext).not.toHaveBeenCalled();
  });

  it("lets a valid endpoint through", async () => {
    const endpoint = `https://push.example/${"a".repeat(1003)}`;
    expect(endpoint).toHaveLength(1024);
    expect(await action(endpoint)).toEqual({ ok: false, message: "reached the server" });
  });
});
