import { devices, expect, test } from "@playwright/test";
import { createAcceptedConversation, LocalTestStack, signInAndOnboard } from "./helpers/stack";

test.describe("M15f: Our Holorie", () => {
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

  test("one keeps a message, both read it, the other removes it", async ({ browser }) => {
    test.setTimeout(120_000);
    const shots = process.env.E2E_SHOTS_DIR;
    const ctxA = await browser.newContext({ baseURL: stack.webUrl, viewport: { width: 1280, height: 800 } });
    const ctxB = await browser.newContext({
      ...devices["Pixel 7"],
      viewport: { width: 360, height: 740 },
      baseURL: stack.webUrl,
    });
    const a = await ctxA.newPage();
    const b = await ctxB.newPage();
    const s = Date.now().toString(36);
    const user = (key: string, name: string) => ({
      email: `kept-${key}-${s}@example.test`,
      username: `kept_${key}_${s}`,
      displayName: name,
    });
    const A = user("a", "Alice Kept");
    const B = user("b", "Bob Kept");
    await signInAndOnboard(stack, a, A);
    await signInAndOnboard(stack, b, B);
    const chat = await createAcceptedConversation(stack, ctxA, ctxB, A.username, B.username);
    await a.goto(`/app/c/${chat}`);
    await b.goto(`/app/c/${chat}`);
    const threadA = a.locator("section.thread:visible");
    const threadB = b.locator("section.thread:visible");

    const text = `remember this ${"long".repeat(30)}`;
    await threadA.getByRole("textbox").fill(text);
    await threadA.getByRole("button", { name: "Send message" }).click();
    await expect(threadB.getByText(text)).toBeVisible();

    // Bob keeps Alice's message, holding it on his phone.
    const held = threadB.locator(".msg", { hasText: "remember this" });
    await held.dispatchEvent("pointerdown", { pointerType: "touch", clientX: 100, clientY: 100 });
    await expect(threadB.getByRole("group", { name: "Message options" })).toBeVisible();
    await held.dispatchEvent("pointerup", { pointerType: "touch", clientX: 100, clientY: 100 });
    if (shots) await b.screenshot({ path: `${shots}/m15f-phone-menu.png` });
    await threadB.getByRole("button", { name: "Keep in Our Holorie" }).click();
    await expect(threadB.getByText("Kept", { exact: true })).toBeVisible();

    await threadA.locator(".msg", { hasText: "remember this" }).click({ button: "right" });
    await expect(threadA.getByRole("button", { name: "Keep in Our Holorie" })).toBeVisible();
    if (shots) await a.screenshot({ path: `${shots}/m15f-desktop-menu.png` });
    await a.keyboard.press("Escape");

    for (const [page, thread, name] of [
      [a, threadA, "desktop"],
      [b, threadB, "phone"],
    ] as const) {
      await thread.getByRole("button", { name: "Chat options" }).click();
      await thread.getByRole("link", { name: "Our Holorie" }).click();
      await expect(page).toHaveURL(new RegExp(`${chat}/holorie$`));
      await expect(page.locator(".kept")).toContainText(text);
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
      expect(await page.locator(".kept-page").evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true);
      if (shots) await page.screenshot({ path: `${shots}/m15f-${name}-page.png` });
    }

    // Alice removes it; Cancel first gives focus back to Remove.
    const remove = a.locator(".kept").getByRole("button", { name: "Remove", exact: true });
    await remove.click();
    await expect(a.getByRole("button", { name: "Cancel" })).toBeFocused();
    await a.getByRole("button", { name: "Cancel" }).click();
    await expect(remove).toBeFocused();
    await remove.click();
    await a.getByRole("alertdialog").getByRole("button", { name: "Remove", exact: true }).click();
    await expect(a.getByText("Nothing kept yet.")).toBeVisible();
    await b.reload();
    await expect(b.getByText("Nothing kept yet.")).toBeVisible();

    await a.getByRole("link", { name: "Back to chat" }).click();
    await expect(threadA.getByText(text)).toBeVisible();

    await ctxA.close();
    await ctxB.close();
  });
});
