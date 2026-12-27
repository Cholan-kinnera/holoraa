import { devices, expect, test, type Locator } from "@playwright/test";
import { createAcceptedConversation, LocalTestStack, signInAndOnboard } from "./helpers/stack";

test.describe("M15d: chat essentials", () => {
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

  test("menu delete, drafts, ticks, unread, pin, mute and temp chat", async ({ browser }) => {
    test.setTimeout(120_000);
    const shots = process.env.E2E_SHOTS_DIR;
    const desktop = { baseURL: stack.webUrl, viewport: { width: 1280, height: 800 } };
    const ctxA = await browser.newContext(desktop);
    // Bob is on a phone: touch, small screen.
    const ctxB = await browser.newContext({ ...devices["Pixel 7"], baseURL: stack.webUrl });
    const ctxC = await browser.newContext(desktop);
    const a = await ctxA.newPage();
    const b = await ctxB.newPage();
    const c = await ctxC.newPage();
    const s = Date.now().toString(36);
    const user = (key: string, name: string) => ({
      email: `ess-${key}-${s}@example.test`,
      username: `ess_${key}_${s}`,
      displayName: name,
    });
    const A = user("a", "Alice Ess");
    const B = user("b", "Bob Ess");
    const C = user("c", "Carol Ess");
    await signInAndOnboard(stack, a, A);
    await signInAndOnboard(stack, b, B);
    await signInAndOnboard(stack, c, C);
    const withBob = await createAcceptedConversation(stack, ctxA, ctxB, A.username, B.username);
    const withCarol = await createAcceptedConversation(stack, ctxA, ctxC, A.username, C.username);
    await a.goto(`/app/c/${withBob}`);
    await b.goto(`/app/c/${withBob}`);
    await c.goto(`/app/c/${withCarol}`);

    const threadA = a.locator("section.thread:visible");
    const threadB = b.locator("section.thread:visible");
    const threadC = c.locator("section.thread:visible");
    const send = async (thread: Locator, text: string) => {
      await thread.getByRole("textbox").fill(text);
      await thread.getByRole("button", { name: "Send message" }).click();
      await expect(thread.locator(".msg", { hasText: text })).toBeVisible();
    };

    // Delete for everyone, from the right-click menu.
    await send(threadA, "delete me");
    await expect(threadB.getByText("delete me")).toBeVisible();
    await threadA.locator(".msg", { hasText: "delete me" }).click({ button: "right" });
    if (shots) await a.screenshot({ path: `${shots}/m15d-desktop-menu.png` });
    await threadA.getByRole("button", { name: "Delete for everyone" }).click();
    await threadA.getByRole("button", { name: "Delete", exact: true }).click();
    await expect(threadA.getByText("delete me")).toHaveCount(0);
    await expect(threadB.getByText("delete me")).toHaveCount(0);

    // The same menu on a phone, by holding.
    await send(threadA, "hold me");
    const held = threadB.locator(".msg", { hasText: "hold me" });
    await held.dispatchEvent("pointerdown", { pointerType: "touch", clientX: 100, clientY: 100 });
    await expect(threadB.getByRole("group", { name: "Message options" })).toBeVisible();
    await held.dispatchEvent("pointerup", { pointerType: "touch", clientX: 100, clientY: 100 });
    if (shots) await b.screenshot({ path: `${shots}/m15d-phone-menu.png` });
    await threadB.locator(".thread__content").dispatchEvent("pointerdown");
    await expect(threadB.getByRole("group", { name: "Message options" })).toHaveCount(0);

    // A draft shows in the list and is still there afterwards.
    const rowBob = a.locator("a.conv-row", { hasText: B.displayName });
    const rowCarol = a.locator("a.conv-row", { hasText: C.displayName });
    await threadA.getByRole("textbox").fill("half written");
    await rowCarol.click();
    await expect(a).toHaveURL(new RegExp(withCarol));
    await expect(rowBob.locator(".conv-row__preview")).toHaveText("Draft: half written");
    if (shots) await a.screenshot({ path: `${shots}/m15d-desktop-draft.png` });
    await a.reload();
    await rowBob.click();
    await expect(threadA.getByRole("textbox")).toHaveValue("half written");
    await threadA.getByRole("textbox").fill("");

    // Ticks in the list: not read while Bob is elsewhere, read once he opens it.
    await b.goto("/app");
    await send(threadA, "tick me");
    await expect(rowBob.getByRole("img", { name: /^(Sent|Delivered)$/ })).toBeVisible();
    await b.locator("a.conv-row").first().click();
    await expect(rowBob.getByRole("img", { name: "Read" })).toBeVisible();

    // Also read when it lands while Bob's app is still connecting: his list doesn't know it yet.
    const early = await b.context().newPage();
    await early.routeWebSocket(/\/v1\/realtime\//, () => {}); // never connects
    await b.goto("about:blank");
    await early.goto("/app");
    await expect(early.locator("a.conv-row").first()).toBeVisible();
    await send(threadA, "early bird");
    await expect(rowBob.getByRole("img", { name: "Read" })).toHaveCount(0);
    await early.locator("a.conv-row").first().click();
    await expect(early.locator("section.thread:visible").getByText("early bird")).toBeVisible();
    await expect(rowBob.getByRole("img", { name: "Read" })).toBeVisible();
    await early.close();
    await b.goto("/app");
    await b.locator("a.conv-row").first().click();

    // Unread filter.
    await send(threadC, "from carol");
    await a.getByRole("button", { name: "Unread", exact: true }).click();
    await expect(a.locator("a.conv-row")).toHaveCount(1);
    await expect(rowCarol).toBeVisible();
    await a.getByRole("button", { name: "All", exact: true }).click();
    await expect(a.locator("a.conv-row")).toHaveCount(2);

    // Pinned chats sort first, and stay there after a reload.
    await expect(a.locator("a.conv-row").first()).toContainText(C.displayName);
    await rowBob.click({ button: "right" });
    await a.getByRole("button", { name: "Pin chat" }).click();
    await expect(a.locator("a.conv-row").first()).toContainText(B.displayName);
    await a.reload();
    await expect(a.locator("a.conv-row").first()).toContainText(B.displayName);

    // Mute, from the chat header: no tab count for that chat.
    await rowCarol.click();
    await expect(a).toHaveURL(new RegExp(withCarol));
    await threadA.getByRole("button", { name: "Chat options" }).click();
    await threadA.getByRole("button", { name: "Mute" }).click();
    await expect(rowCarol.getByText("Muted")).toBeAttached();
    await rowBob.click();
    await expect(a).toHaveURL(new RegExp(withBob));
    await send(threadC, "quiet one");
    await expect(rowCarol.locator(".conv-row__badge")).toBeVisible();
    await expect(a).not.toHaveTitle(/^\(/);
    if (shots) await a.screenshot({ path: `${shots}/m15d-desktop-list.png` });

    // Temp chat from the menu on desktop.
    for (const [name, banners] of [["Turn temp chat on", 1], ["Turn temp chat off", 0]] as const) {
      await threadA.getByRole("button", { name: "Chat options" }).click();
      await threadA.getByRole("button", { name }).click();
      await expect(threadB.locator(".temp-banner")).toHaveCount(banners);
    }

    // And by pulling up past the newest message on the phone.
    const scroller = threadB.locator(".thread__scroll");
    const touch = (type: string, y: number) => {
      const point = [{ identifier: 0, clientX: 100, clientY: y }];
      const touches = type === "touchend" ? [] : point;
      return scroller.dispatchEvent(type, { touches, targetTouches: touches, changedTouches: point });
    };
    for (const [word, banners] of [["on", 1], ["off", 0]] as const) {
      await touch("touchstart", 500);
      await touch("touchmove", 380);
      await expect(threadB.locator(".pull-hint")).toHaveText(`Release to turn ${word} temp chat`);
      if (shots) await b.screenshot({ path: `${shots}/m15d-phone-pull-${word}.png` });
      await touch("touchend", 380);
      await expect(threadB.locator(".temp-banner")).toHaveCount(banners);
      await expect(threadA.locator(".temp-banner")).toHaveCount(banners);
    }

    await b.goto("/app");
    if (shots) await b.screenshot({ path: `${shots}/m15d-phone-list.png` });

    await ctxA.close();
    await ctxB.close();
    await ctxC.close();
  });
});
