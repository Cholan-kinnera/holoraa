import { expect, test } from "@playwright/test";
import { createAcceptedConversation, LocalTestStack, signInAndOnboard } from "./helpers/stack";

const SECTIONS = [
  { link: "Edit profile", path: "account", heading: "Edit profile" },
  { link: "Password", path: "password", heading: /password/i },
  { link: "Privacy and blocked people", path: "privacy", heading: "Privacy" },
  { link: "Notifications and sounds", path: "notifications", heading: "Notifications and sounds" },
  { link: "Appearance", path: "appearance", heading: "Appearance" },
] as const;

test.describe("M15c: settings and themes", () => {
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

  test("every section opens on phone and desktop, unblock works, and the theme persists", async ({ browser }) => {
    const shots = process.env.E2E_SHOTS_DIR;
    const ctxA = await browser.newContext({ baseURL: stack.webUrl, viewport: { width: 390, height: 780 } });
    const ctxB = await browser.newContext({ baseURL: stack.webUrl, viewport: { width: 1280, height: 800 } });
    const a = await ctxA.newPage();
    const b = await ctxB.newPage();
    const s = Date.now().toString(36);
    const A = { email: `set-a-${s}@example.test`, username: `set_a_${s}`, displayName: "Alice Set" };
    const B = { email: `set-b-${s}@example.test`, username: `set_b_${s}`, displayName: "Bob Set" };
    const C = { email: `set-c-${s}@example.test`, username: `set_c_${s}`, displayName: "Cara Set" };
    await signInAndOnboard(stack, a, A);
    await signInAndOnboard(stack, b, B);
    const ctxC = await browser.newContext({ baseURL: stack.webUrl });
    await signInAndOnboard(stack, await ctxC.newPage(), C);

    const conv = await createAcceptedConversation(stack, ctxA, ctxB, A.username, B.username);
    await a.goto(`/app/c/${conv}`);
    const thread = a.locator("section.thread:visible");
    await thread.getByRole("textbox").fill("hello from the settings test");
    await thread.getByRole("button", { name: "Send message" }).click();
    await expect(thread.locator(".msg").first()).toBeVisible();

    // Alice blocks Cara through the API route the app uses.
    const session = await ctxA.request.get(`${stack.apiLocalhostUrl}/v1/auth/session`);
    const { csrfToken } = (await session.json()) as { csrfToken: string };
    const blocked = await ctxA.request.post(`${stack.apiLocalhostUrl}/v1/users/${C.username}/block`, {
      headers: { Origin: stack.webUrl, "X-CSRF-Token": csrfToken },
    });
    expect(blocked.ok()).toBe(true);

    await a.goto("/app/profile");
    await expect(a.getByRole("link", { name: "Edit profile" })).toBeVisible();
    await expect(a.locator('input[name="username"]')).toHaveCount(0);
    if (shots) await a.screenshot({ path: `${shots}/m15c-profile-phone.png` });

    for (const [page, size] of [[a, "phone"], [b, "desktop"]] as const) {
      await page.goto("/app/settings");
      const list = page.getByRole("navigation", { name: "Settings" });
      await expect(list).toBeVisible();
      await page.waitForTimeout(1200); // let the page transition finish
      if (shots) await page.screenshot({ path: `${shots}/m15c-settings-${size}.png` });
      for (const section of SECTIONS) {
        await list.getByRole("link", { name: section.link, exact: true }).click();
        await page.waitForURL(new RegExp(`/app/settings/${section.path}$`));
        await expect(page.getByRole("heading", { name: section.heading }).first()).toBeVisible();
        if (size === "phone") {
          await expect(list).toBeHidden();
          await page.getByRole("link", { name: "← Settings" }).click();
          await page.waitForURL(/\/app\/settings$/);
        } else {
          await expect(list).toBeVisible();
        }
      }
    }

    // The character grid waits until asked for.
    await a.goto("/app/settings/account");
    await expect(a.locator(".avatar-picker__grid")).toHaveCount(0);
    await a.getByRole("button", { name: "Change photo" }).click();
    await expect(a.locator(".avatar-picker__grid")).toBeVisible();

    await a.goto("/app/settings/privacy");
    await expect(a.getByText(`@${C.username}`)).toBeVisible();
    await a.getByRole("button", { name: "Unblock" }).click();
    await expect(a.getByText("You haven’t blocked anyone.")).toBeVisible();

    const html = a.locator("html");
    for (const [label, value] of [["Black", "black"], ["Light", "light"]] as const) {
      await a.goto("/app/settings/appearance");
      await a.getByRole("radio", { name: new RegExp(`^${label}`) }).check();
      await expect(html).toHaveAttribute("data-theme", value);
      await a.reload();
      await expect(html).toHaveAttribute("data-theme", value);
      await expect(a.getByRole("radio", { name: new RegExp(`^${label}`) })).toBeChecked();
    }
    if (shots) await a.screenshot({ path: `${shots}/m15c-appearance-light.png` });
    await a.goto(`/app/c/${conv}`);
    await expect(a.locator("section.thread:visible .msg").first()).toBeVisible();
    await a.waitForTimeout(1200);
    if (shots) await a.screenshot({ path: `${shots}/m15c-chat-light.png` });

    await ctxA.close();
    await ctxB.close();
    await ctxC.close();
  });
});
