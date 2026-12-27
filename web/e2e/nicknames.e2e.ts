import { devices, expect, test } from "@playwright/test";
import { createAcceptedConversation, LocalTestStack, signInAndOnboard } from "./helpers/stack";

test.describe("M19b: nicknames and details", () => {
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

  test("a nickname shows for both, survives a reload, and the panel can block", async ({ browser }) => {
    test.setTimeout(120_000);
    const shots = process.env.E2E_SHOTS_DIR;
    const options = { baseURL: stack.webUrl };
    const ctxA = await browser.newContext({ ...options, viewport: { width: 1280, height: 800 } });
    const ctxB = await browser.newContext({ ...devices["Pixel 7"], ...options, viewport: { width: 360, height: 740 } });
    const a = await ctxA.newPage();
    const b = await ctxB.newPage();
    const s = Date.now().toString(36);
    const A = { email: `nick-a-${s}@example.test`, username: `nick_a_${s}`, displayName: "Ana Nick" };
    const B = { email: `nick-b-${s}@example.test`, username: `nick_b_${s}`, displayName: "Ben Nick" };
    await signInAndOnboard(stack, a, A);
    await signInAndOnboard(stack, b, B);
    const conv = await createAcceptedConversation(stack, ctxA, ctxB, A.username, B.username);
    for (const page of [a, b]) {
      await page.goto(`/app/c/${conv}`);
      await expect(page.locator('section.thread:visible[data-connection-state="CONNECTED"]')).toBeVisible();
    }
    await a.getByRole("textbox", { name: /Message/ }).fill("hello");
    await a.getByRole("textbox", { name: /Message/ }).press("Enter");
    await expect(b.locator("section.thread:visible").getByText("hello")).toBeVisible();

    const open = (page: typeof a) => page.getByRole("button", { name: "Chat details" }).click();
    const panel = (page: typeof a) => page.getByRole("dialog", { name: "Chat details" });
    await open(a);
    await panel(a).getByRole("textbox", { name: "Nickname for Ben Nick" }).fill("Benny");
    await panel(a).getByRole("button", { name: "Save" }).click();
    await expect(panel(a).getByRole("status")).toHaveText("Nickname saved");
    if (shots) await a.screenshot({ path: `${shots}/m19b-panel-desktop.png` });
    // Dragging a selection off the panel must not close it; a click beside it does.
    const box = (await panel(a).getByRole("textbox").boundingBox())!;
    await a.mouse.move(box.x + 60, box.y + 20);
    await a.mouse.down();
    await a.mouse.move(300, box.y + 20);
    await a.mouse.up();
    await expect(panel(a)).toBeVisible();
    await a.mouse.click(300, 400);
    await expect(panel(a)).toBeHidden();
    await expect(a).toHaveTitle(/Benny/);
    await expect(a.getByRole("button", { name: "Chat details" })).toBeFocused();

    await expect(a.locator("section.thread:visible h1")).toHaveText("Benny");
    await expect(a.locator("a.conv-row")).toContainText("Benny");
    await expect(a.locator(".thread-event")).toContainText("You set Ben Nick’s nickname to Benny");
    await expect(b.locator(".thread-event")).toContainText("Ana Nick set your nickname to Benny");
    await a.reload();
    await expect(a.locator("section.thread:visible h1")).toHaveText("Benny");

    await open(b);
    await expect(panel(b).getByText("Ana Nick calls you Benny.")).toBeVisible();
    await expect.poll(() => panel(b).evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true);
    if (shots) await b.screenshot({ path: `${shots}/m19b-panel-phone.png` });

    // Block asks first.
    await panel(b).getByRole("button", { name: "Block" }).click();
    await expect(panel(b).getByRole("button", { name: "Cancel" })).toBeFocused();
    await panel(b).getByRole("group", { name: "Confirm block" }).getByRole("button", { name: "Block" }).click();
    await expect(panel(b)).toBeHidden();
    await open(a);
    await panel(a).getByRole("textbox", { name: "Nickname for Ben Nick" }).fill("Too late");
    await panel(a).getByRole("button", { name: "Save" }).click();
    await expect(panel(a).getByRole("alert")).toBeVisible();
    await ctxA.close();
    await ctxB.close();
  });
});
