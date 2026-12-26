import { beforeEach, describe, expect, it, vi } from "vitest";

const requestContext = vi.fn();
const getSession = vi.fn();
vi.mock("next/navigation", () => ({ redirect: vi.fn() }));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("@/lib/auth/server", () => ({
  requestContext,
  getSession,
  currentCookieHeader: vi.fn(),
  readOnlyContext: vi.fn(),
  applyCookies: vi.fn(),
  clearSessionCookies: vi.fn(),
}));

const { setPasswordAction, updateProfileAction } = await import("./actions");

function form(values: Record<string, string>): FormData {
  const data = new FormData();
  for (const [key, value] of Object.entries(values)) data.set(key, value);
  return data;
}

beforeEach(() => {
  requestContext.mockReset();
  getSession.mockResolvedValue({ state: "signed-in", user: { username: "ada_lovelace", email: "ada@example.com" } });
});

describe("setPasswordAction", () => {
  it.each(["short", "p".repeat(129), "Ada_Lovelace", "ADA@example.com"])("refuses %s", async (password) => {
    const state = await setPasswordAction({ error: null }, form({ password }));
    expect(state.error).toContain("10 to 128");
    expect(requestContext).not.toHaveBeenCalled();
  });

  it("refuses an empty current password", async () => {
    const state = await setPasswordAction({ error: null }, form({ password: "long enough one", currentPassword: "" }));
    expect(state.error).toBe("Enter your current password.");
    expect(requestContext).not.toHaveBeenCalled();
  });
});

describe("updateProfileAction at setup", () => {
  it("checks the password before saving the profile", async () => {
    const state = await updateProfileAction(
      { status: "idle", message: null },
      form({ isSetup: "1", username: "ada_lovelace", displayName: "Ada", password: "ada_lovelace" }),
    );
    expect(state.status).toBe("error");
    expect(requestContext).not.toHaveBeenCalled();
  });
});
