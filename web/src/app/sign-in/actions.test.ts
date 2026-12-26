import { describe, expect, it, vi } from "vitest";

const requestContext = vi.fn();
vi.mock("next/navigation", () => ({ redirect: vi.fn() }));
vi.mock("@/lib/auth/server", () => ({
  requestContext,
  currentCookieHeader: vi.fn(),
  applyCookies: vi.fn(),
}));

const { passwordSignInAction } = await import("./actions");

const INITIAL = { identifier: "", error: null };

function form(values: Record<string, string>): FormData {
  const data = new FormData();
  for (const [key, value] of Object.entries(values)) data.set(key, value);
  return data;
}

describe("passwordSignInAction", () => {
  it.each([
    [{ identifier: "ab", password: "x" }, "Enter your username or email."],
    [{ identifier: "ada", password: "" }, "Enter your password."],
    [{ identifier: "ada", password: "p".repeat(129) }, "Enter your password."],
  ])("refuses bad input before calling the API", async (values, error) => {
    const state = await passwordSignInAction(INITIAL, form(values));
    expect(state.error).toBe(error);
    expect(requestContext).not.toHaveBeenCalled();
  });

  it("never returns the password", async () => {
    requestContext.mockResolvedValue({ ok: false, message: "no" });
    const state = await passwordSignInAction(INITIAL, form({ identifier: " ada ", password: "secret-password" }));
    expect(state).toEqual({ identifier: "ada", error: "no" });
  });
});
