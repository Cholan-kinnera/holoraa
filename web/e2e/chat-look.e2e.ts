import { devices, expect, test } from "@playwright/test";
import { createAcceptedConversation, LocalTestStack, signInAndOnboard } from "./helpers/stack";

test.describe("M18: chat looks", () => {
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

  test("one person picks a theme and wallpaper and both see it", async ({ browser }) => {
    test.setTimeout(120_000);
    const shots = process.env.E2E_SHOTS_DIR;
    const options = { baseURL: stack.webUrl };
    const ctxA = await browser.newContext({ ...options, viewport: { width: 1280, height: 800 } });
    const ctxB = await browser.newContext({ ...devices["Pixel 7"], ...options, viewport: { width: 360, height: 740 } });
    const a = await ctxA.newPage();
    const b = await ctxB.newPage();
    const s = Date.now().toString(36);
    const A = { email: `look-a-${s}@example.test`, username: `look_a_${s}`, displayName: "Ana Look" };
    const B = { email: `look-b-${s}@example.test`, username: `look_b_${s}`, displayName: "Ben Look" };
    await signInAndOnboard(stack, a, A);
    await signInAndOnboard(stack, b, B);
    const conv = await createAcceptedConversation(stack, ctxA, ctxB, A.username, B.username);
    await a.goto(`/app/c/${conv}`);
    await b.goto(`/app/c/${conv}`);
    for (const page of [a, b]) {
      await expect(page.locator('section.thread:visible[data-connection-state="CONNECTED"]')).toBeVisible();
    }

    await b.getByRole("button", { name: "Chat options" }).click();
    await b.getByRole("button", { name: "Chat look" }).click();
    const dialog = b.getByRole("dialog", { name: "Chat look" });
    await dialog.getByText("Forest").click();
    await expect(dialog.getByRole("radio", { name: "Forest" })).toBeChecked();
    await dialog.getByText("Aurora").click();
    await expect(dialog.getByRole("radio", { name: "Aurora" })).toBeChecked();
    if (shots) await b.screenshot({ path: `${shots}/m18-picker-phone.png` });
    await dialog.getByRole("button", { name: "Done" }).click();
    await expect(dialog).toBeHidden();

    for (const page of [a, b]) {
      const thread = page.locator("section.thread:visible");
      await expect(thread).toHaveAttribute("data-chat-theme", "forest");
      await expect(thread).toHaveAttribute("data-chat-wallpaper", "aurora");
    }
    // Say something first: an empty chat shows its greeting instead.
    const box = a.getByRole("textbox", { name: /Message/ });
    await box.fill("new colours");
    await box.press("Enter");
    // Both see who changed what, in the right words, and can change it again from there.
    await expect(b.locator(".thread-event").first()).toContainText("You changed the theme to Forest");
    const line = a.locator(".thread-event", { hasText: "changed the wallpaper to Aurora" });
    await expect(line).toContainText("Ben Look");
    await line.getByRole("button", { name: "Change" }).click();
    await a.getByRole("dialog", { name: "Chat look" }).getByRole("button", { name: "Done" }).click();
    await expect(b.locator("section.thread:visible").getByText("new colours")).toBeVisible();
    await a.reload();
    await expect(a.locator("section.thread:visible")).toHaveAttribute("data-chat-theme", "forest");
    await expect(a.locator("section.thread:visible").getByText("new colours")).toBeVisible();
    await expect(a.locator(".thread-event")).toHaveCount(2);

    // Any emoji can be a reaction, not only the usual few.
    await a.locator(".msg-row").hover();
    await a.locator(".msg-row").getByRole("button", { name: "React", exact: true }).click();
    await a.getByRole("button", { name: "More emoji" }).click();
    if (shots) await a.screenshot({ path: `${shots}/m19-emoji.png` });
    await a.getByRole("button", { name: "🫶" }).click();
    await expect(b.locator(".msg-reaction")).toHaveText("🫶");
    if (shots) {
      await a.screenshot({ path: `${shots}/m18-look-desktop.png` });
      await b.screenshot({ path: `${shots}/m18-look-phone.png` });
    }

    await ctxA.close();
    await ctxB.close();
  });
});
