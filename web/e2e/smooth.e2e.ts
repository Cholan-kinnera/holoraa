import { devices, expect, test, type Locator } from "@playwright/test";
import { createAcceptedConversation, LocalTestStack, signInAndOnboard } from "./helpers/stack";

test.describe("M16a: smooth chat", () => {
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

  test("double-click a line, floating menus, reactions and quiet chat rows", async ({ browser }) => {
    test.setTimeout(120_000);
    const shots = process.env.E2E_SHOTS_DIR;
    const ctxA = await browser.newContext({ baseURL: stack.webUrl, viewport: { width: 1280, height: 800 } });
    const ctxB = await browser.newContext({ ...devices["Pixel 7"], viewport: { width: 360, height: 740 }, baseURL: stack.webUrl });
    const a = await ctxA.newPage();
    const b = await ctxB.newPage();
    const s = Date.now().toString(36);
    const A = { email: `smooth-a-${s}@example.test`, username: `smooth_a_${s}`, displayName: "Alice Smooth" };
    const B = { email: `smooth-b-${s}@example.test`, username: `smooth_b_${s}`, displayName: "Bob Smooth" };
    await signInAndOnboard(stack, a, A);
    await signInAndOnboard(stack, b, B);
    const conv = await createAcceptedConversation(stack, ctxA, ctxB, A.username, B.username);
    await a.goto(`/app/c/${conv}`);
    await b.goto(`/app/c/${conv}`);
    const threadA = a.locator("section.thread:visible");
    const threadB = b.locator("section.thread:visible");

    for (let i = 1; i <= 16; i++) {
      await threadA.getByRole("textbox").fill(`line number ${i}`);
      await threadA.getByRole("button", { name: "Send message" }).click();
      await expect(threadA.locator(".msg", { hasText: `line number ${i}` })).toBeVisible();
    }
    await expect(threadB.locator(".msg", { hasText: "line number 16" })).toBeVisible();
    const row = (thread: Locator, n: number) => thread.locator(".msg-row", { hasText: new RegExp(`line number ${n}\\s`) });

    // The empty part of a line, beside their bubbles and beside mine.
    await threadB.getByRole("textbox").fill("from bob");
    await threadB.getByRole("button", { name: "Send message" }).click();
    await expect(threadA.locator(".msg", { hasText: "from bob" })).toBeVisible(); // it moves the lines above
    for (const [text, x] of [
      ["line number 14", 0.05],
      ["from bob", 0.95],
    ] as const) {
      const box = (await threadA.locator(".msg-row", { hasText: text }).boundingBox())!;
      await a.mouse.dblclick(box.x + box.width * x, box.y + box.height / 2);
      await expect(threadA.locator(".composer__reply")).toContainText(text);
      await expect(threadA.getByRole("textbox")).toBeFocused();
      await threadA.getByRole("button", { name: "Cancel" }).click();
    }

    const boxes = () => threadA.locator(".msg").evaluateAll((all) => all.map((m) => JSON.stringify(m.getBoundingClientRect())));
    const scroll = () => threadA.locator(".thread__scroll").evaluate((el) => [el.scrollTop, el.scrollWidth - el.clientWidth]);
    const floatingStaysInside = async (thread: Locator) => {
      const menu = (await thread.locator(".msg-float").boundingBox())!;
      const pane = (await thread.locator(".thread__scroll").boundingBox())!;
      expect(menu.x).toBeGreaterThanOrEqual(pane.x);
      expect(menu.y).toBeGreaterThanOrEqual(pane.y);
      expect(menu.x + menu.width).toBeLessThanOrEqual(pane.x + pane.width);
      expect(menu.y + menu.height).toBeLessThanOrEqual(pane.y + pane.height);
    };

    await row(threadA, 14).hover();
    if (shots) await a.screenshot({ path: `${shots}/m16a-hover.png` });
    const before = await boxes();
    const at = await scroll();
    for (const [name, group, shot] of [
      ["React", "Reactions", "emoji-bar"],
      ["Message options", "Message options", "menu-bottom"],
    ] as const) {
      await row(threadA, 16).hover();
      await row(threadA, 16).getByRole("button", { name, exact: true }).click();
      await expect(threadA.getByRole("group", { name: group, exact: true }).and(threadA.locator(".msg-float"))).toBeVisible();
      expect(await boxes()).toEqual(before);
      expect(await scroll()).toEqual(at);
      await floatingStaysInside(threadA);
      // Opened with the mouse: no focus ring on the first item.
      expect(await a.evaluate(() => getComputedStyle(document.activeElement!).outlineStyle)).toBe("none");
      if (shots) await a.screenshot({ path: `${shots}/m16a-${shot}.png` });
      await a.keyboard.press("Escape");
      await expect(threadA.locator(".msg-float")).toHaveCount(0);
      expect(await boxes()).toEqual(before);
    }

    // Opened with the keyboard: the ring is there.
    await row(threadA, 16).locator(".msg").focus();
    await a.keyboard.press("Enter");
    await expect(threadA.locator(".msg-float")).toBeVisible();
    expect(await a.evaluate(() => getComputedStyle(document.activeElement!).outlineStyle)).toBe("solid");
    await a.keyboard.press("Escape");

    // Near the top of the thread the menu flips below.
    await row(threadA, 1).evaluate((el) => el.scrollIntoView({ block: "start" }));
    await row(threadA, 1).hover();
    await row(threadA, 1).getByRole("button", { name: "React", exact: true }).click();
    await floatingStaysInside(threadA);
    await a.keyboard.press("Escape");
    await row(threadA, 1).hover();
    await row(threadA, 1).getByRole("button", { name: "Message options" }).click();
    await floatingStaysInside(threadA);
    if (shots) await a.screenshot({ path: `${shots}/m16a-menu-top.png` });
    await a.keyboard.press("Escape");

    // A reaction reaches both.
    await row(threadA, 16).hover();
    await row(threadA, 16).getByRole("button", { name: "React", exact: true }).click();
    await threadA.getByRole("button", { name: "👍" }).click();
    await expect(threadA.locator(".msg-reaction")).toHaveText("👍");
    await expect(threadB.locator(".msg-reaction")).toHaveText("👍");
    if (shots) await a.screenshot({ path: `${shots}/m16a-reaction.png` });

    // A double-click on an emoji reacts; it must not reply to whatever lies under the bar.
    await row(threadA, 16).hover();
    await row(threadA, 16).getByRole("button", { name: "React", exact: true }).click();
    await threadA.getByRole("button", { name: "❤️", exact: true }).dblclick();
    await expect(threadA.locator(".msg-reaction")).toHaveText("❤️");
    await expect(threadA.locator(".composer__reply")).toHaveCount(0);

    // Tapping a quote goes to the original.
    await row(threadA, 1).locator(".msg").dblclick();
    await threadA.getByRole("textbox").fill("about the first");
    await a.keyboard.press("Enter");
    await threadA.getByTitle("Show the original").click();
    await expect(row(threadA, 1)).toHaveClass(/msg-row--flash/);
    await expect(row(threadA, 1)).toBeInViewport();

    // On a 360px phone: hold for the menu, and nothing scrolls sideways.
    const held = threadB.locator(".msg", { hasText: "line number 16" }); // the menu joins the row text
    await held.dispatchEvent("pointerdown", { pointerType: "touch", clientX: 100, clientY: 100 });
    await expect(threadB.locator(".msg-float")).toBeVisible();
    await held.dispatchEvent("pointerup", { pointerType: "touch", clientX: 100, clientY: 100 });
    await floatingStaysInside(threadB);
    expect(await b.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(360);
    if (shots) await b.screenshot({ path: `${shots}/m16a-phone-menu.png` });

    // The open chat is a soft fill, with no line or outline.
    await expect(a.locator("a.conv-row--active")).toHaveCSS("box-shadow", "none");
    if (shots) await a.locator("a.conv-row--active").hover();
    if (shots) await a.screenshot({ path: `${shots}/m16a-chat-list.png` });

    await ctxA.close();
    await ctxB.close();
  });
});
