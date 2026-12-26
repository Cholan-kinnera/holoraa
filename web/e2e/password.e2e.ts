import { expect, test, type Page } from "@playwright/test";
import { E2E_PASSWORD, LocalTestStack, signInAndOnboard } from "./helpers/stack";

const NEW_PASSWORD = "a brand new passphrase";

async function signOut(page: Page): Promise<void> {
  await page.goto("/app/settings");
  await page.getByRole("button", { name: "Sign out" }).click();
  await page.waitForURL(/\/sign-in/);
}

async function submitSignIn(page: Page, identifier: string, password: string): Promise<void> {
  await page.locator('input[name="identifier"]').fill(identifier);
  await page.locator('input[name="password"]').fill(password);
  await page.getByRole("button", { name: "Sign in", exact: true }).click();
}

test.describe("M15b: password sign-in", () => {
  let stack: LocalTestStack;

  test.beforeAll(async () => {
    stack = await LocalTestStack.create();
    stack.migrateUp();
    stack.clearOtpRateLimits();
    await stack.startApi();
    await stack.startWeb();
  });

  test.afterAll(async () => {
    await stack.stopAll();
  });

  test("sign up, sign in by username, and reset a forgotten password", async ({ browser }) => {
    const shots = process.env.E2E_SHOTS_DIR;
    const context = await browser.newContext({ baseURL: stack.webUrl, viewport: { width: 1280, height: 800 } });
    const page = await context.newPage();
    const s = Date.now().toString(36);
    const user = { email: `pw-${s}@example.test`, username: `pw_${s}`, displayName: "Pat Word" };

    await page.goto("/sign-in");
    if (shots) await page.screenshot({ path: `${shots}/m15b-sign-in-desktop.png` });
    await page.setViewportSize({ width: 390, height: 780 });
    if (shots) await page.screenshot({ path: `${shots}/m15b-sign-in-phone.png` });
    await page.setViewportSize({ width: 1280, height: 800 });

    await signInAndOnboard(stack, page, user);
    await signOut(page);

    await submitSignIn(page, user.username, "not the password");
    await expect(page.getByText("Wrong username, email or password.")).toBeVisible();
    await submitSignIn(page, user.username, E2E_PASSWORD);
    await page.waitForURL(/\/app$/);
    await signOut(page);

    stack.clearOtpRateLimits();
    const startedAt = Date.now();
    await page.getByRole("link", { name: "Forgot password?" }).click();
    await page.locator('input[name="email"]').fill(user.email);
    await page.getByRole("button", { name: "Send code" }).click();
    await page.locator('input[name="code"]').waitFor({ state: "visible" });
    await page.locator('input[name="code"]').fill(await stack.readLatestOtpFor(user.email, startedAt));
    await page.getByRole("button", { name: "Continue" }).click();
    await page.waitForURL(/\/app\/password$/);
    await page.locator('input[name="password"]').fill(NEW_PASSWORD);
    await page.getByRole("button", { name: "Save password" }).click();
    await page.waitForURL(/\/app$/);
    await signOut(page);

    await submitSignIn(page, user.username, E2E_PASSWORD);
    await expect(page.getByText("Wrong username, email or password.")).toBeVisible();
    await submitSignIn(page, user.username, NEW_PASSWORD);
    await page.waitForURL(/\/app$/);
    await context.close();
  });
});
