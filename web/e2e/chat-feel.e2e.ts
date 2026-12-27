import { devices, expect, test } from "@playwright/test";
import { createAcceptedConversation, LocalTestStack, signInAndOnboard } from "./helpers/stack";

test.describe("M12b: chat feel", () => {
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

  test("online, typing, reply, reaction and hiding last seen", async ({ browser }) => {
    const shots = process.env.E2E_SHOTS_DIR;
    const ctxA = await browser.newContext({ baseURL: stack.webUrl, viewport: { width: 1280, height: 800 } });
    // Bob is on a phone: touch, small screen.
    const ctxB = await browser.newContext({ ...devices["Pixel 7"], baseURL: stack.webUrl });
    const a = await ctxA.newPage();
    const b = await ctxB.newPage();
    const s = Date.now().toString(36);
    const A = { email: `feel-a-${s}@example.test`, username: `feel_a_${s}`, displayName: "Alice Feel" };
    const B = { email: `feel-b-${s}@example.test`, username: `feel_b_${s}`, displayName: "Bob Feel" };
    await signInAndOnboard(stack, a, A);
    await signInAndOnboard(stack, b, B);
    const conv = await createAcceptedConversation(stack, ctxA, ctxB, A.username, B.username);
    await a.goto(`/app/c/${conv}`);
    await b.goto(`/app/c/${conv}`);

    const threadA = a.locator("section.thread:visible");
    const threadB = b.locator("section.thread:visible");
    await expect(threadA.locator(".thread__handle")).toHaveText("online");
    await expect(threadB.locator(".thread__handle")).toHaveText("online");

    // Switching away shows "away"; coming back shows "online".
    const setHidden = (hidden: boolean) =>
      b.evaluate((value) => {
        Object.defineProperty(document, "hidden", { configurable: true, get: () => value });
        document.dispatchEvent(new Event("visibilitychange"));
      }, hidden);
    await setHidden(true);
    await expect(threadA.locator(".thread__handle")).toHaveText("away");
    await setHidden(false);
    await expect(threadA.locator(".thread__handle")).toHaveText("online");
    await expect(threadA.locator(".live")).toHaveCount(0);

    await threadA.getByRole("textbox").pressSequentially("lunch tomorrow?");
    await expect(threadB.locator(".thread__handle")).toHaveText("typing…");
    await expect(threadB.locator(".typing-peek")).toBeVisible();
    if (shots) await b.screenshot({ path: `${shots}/m12d-typing.png` });
    await a.keyboard.press("Enter");
    await expect(threadB.getByText("lunch tomorrow?")).toBeVisible();
    await expect(threadB.locator(".thread__handle")).toHaveText("online");

    // Bob replies to it: the quote arrives decrypted on both sides.
    // With the keyboard up the page is short; the message box must stay on screen.
    const size = b.viewportSize()!;
    await b.setViewportSize({ width: size.width, height: 420 });
    const box = await threadB.getByRole("textbox").boundingBox();
    expect(box!.y + box!.height).toBeLessThanOrEqual(420);
    if (shots) await b.screenshot({ path: `${shots}/m12b-phone-keyboard.png` });
    await b.setViewportSize(size);
    await expect(b.locator('meta[name="viewport"]')).toHaveAttribute("content", /interactive-widget=resizes-content/);

    // On touch, the actions appear after tapping the message.
    await expect(threadB.getByRole("button", { name: "Message options" })).toBeHidden();
    await threadB.getByText("lunch tomorrow?").tap();
    await threadB.getByRole("button", { name: "Message options" }).click();
    await threadB.getByRole("button", { name: "Reply" }).click();
    await threadB.getByRole("textbox").fill("yes, one o'clock");
    await threadB.getByRole("button", { name: "Send message" }).click();
    await expect(threadA.locator(".msg-quote .quote__text")).toHaveText("lunch tomorrow?");
    await expect(threadB.locator(".msg-quote .quote__text")).toHaveText("lunch tomorrow?");
    await expect(a.locator("a.conv-row .conv-row__preview")).toHaveText("yes, one o'clock");

    // Alice reacts to the reply; Bob sees it, Alice can take it back.
    await threadA.locator(".msg-row", { hasText: "one o'clock" }).getByRole("button", { name: "React", exact: true }).click();
    await threadA.getByRole("button", { name: "👍" }).click();
    await expect(threadB.locator(".msg-reaction")).toHaveText("👍");
    await expect(threadA.locator(".msg-reaction")).toHaveText("👍");
    if (shots) await a.screenshot({ path: `${shots}/m12b-desktop.png` });
    if (shots) await b.screenshot({ path: `${shots}/m12b-phone.png` });

    // A reload still shows the reaction.
    await b.reload();
    await expect(b.locator("section.thread:visible .msg-reaction")).toHaveText("👍");

    await threadA.getByRole("button", { name: "Remove your 👍 reaction" }).click();
    await expect(b.locator("section.thread:visible .msg-reaction")).toHaveCount(0);

    // With a mouse, double-clicking a message starts a reply, ready to type.
    await threadA.locator(".msg", { hasText: "lunch tomorrow?" }).first().dblclick();
    await expect(threadA.locator(".composer__reply")).toContainText("lunch tomorrow?");
    await expect(threadA.getByRole("textbox")).toBeFocused();
    if (shots) {
      await a.waitForTimeout(300); // the reply bar has opened
      await a.screenshot({ path: `${shots}/m19i-reply-desktop.png` });
      await a.evaluate(() => (document.documentElement.dataset.theme = "light"));
      await a.screenshot({ path: `${shots}/m19i-reply-light.png` });
      await a.evaluate(() => delete document.documentElement.dataset.theme);
    }
    await threadA.getByRole("button", { name: "Cancel" }).click();
    await expect(threadA.getByRole("textbox")).toBeFocused();

    // Phone gestures: swipe to reply, hold for the menu, tap twice for a heart.
    const bubble = threadB.locator(".msg", { hasText: "lunch tomorrow?" }).first();
    const touch = (type: string, x = 100) => bubble.dispatchEvent(type, { pointerType: "touch", clientX: x, clientY: 100 });
    await touch("pointerdown");
    await touch("pointermove", 180);
    await touch("pointerup", 180);
    await expect(threadB.locator(".composer__reply")).toContainText("lunch tomorrow?");
    if (shots) {
      await b.waitForTimeout(300);
      await b.screenshot({ path: `${shots}/m19i-reply-phone.png` });
    }
    await threadB.getByRole("button", { name: "Cancel" }).click();
    await touch("pointerdown");
    await expect(threadB.getByRole("group", { name: "Choose a reaction" })).toBeVisible();
    await touch("pointerup");
    if (shots) await b.screenshot({ path: `${shots}/m12d-hold.png` });
    await threadB.locator(".thread__content").dispatchEvent("pointerdown");
    await expect(threadB.getByRole("group", { name: "Choose a reaction" })).toHaveCount(0);
    for (let i = 0; i < 2; i++) {
      await touch("pointerdown");
      await touch("pointerup");
    }
    await expect(threadB.getByRole("button", { name: "Remove your ❤️ reaction" })).toBeVisible();

    // The security code stays out of sight until asked for.
    await threadA.getByRole("button", { name: "Encrypted", exact: true }).click();
    await expect(threadA.getByLabel("Security code")).toHaveCount(0);
    await threadA.getByRole("button", { name: "Verify security code" }).click();
    await expect(threadA.getByLabel("Security code")).toBeVisible();
    await threadA.getByRole("button", { name: "Close" }).click();

    // Temp chat: seen messages go when either person leaves; older ones stay.
    await threadA.getByRole("button", { name: "Chat details" }).click();
    await threadA.getByRole("button", { name: "Turn temp chat on" }).click();
    await expect(threadB.locator(".temp-banner")).toBeVisible();
    await threadA.getByRole("textbox").fill("this will vanish");
    await threadA.getByRole("button", { name: "Send message" }).click();
    await expect(threadB.getByText("this will vanish")).toBeVisible();
    if (shots) await b.screenshot({ path: `${shots}/m13-phone.png` });
    await threadB.getByRole("link", { name: "Back to chats" }).click();
    await expect(threadA.getByText("this will vanish")).toHaveCount(0);

    // Unseen, it waits even when its sender leaves, and the list doesn't show it.
    await threadA.getByRole("textbox").fill("waits for you");
    await threadA.getByRole("button", { name: "Send message" }).click();
    await expect(b.locator("a.conv-row").first()).toContainText("Temp message");
    await expect(b.getByText("waits for you")).toHaveCount(0);
    await a.reload();
    await b.locator("a.conv-row").first().click();
    await expect(threadB.getByText("waits for you")).toBeVisible();
    await threadB.getByRole("link", { name: "Back to chats" }).click();
    await expect(threadA.getByText("waits for you")).toHaveCount(0);

    await b.locator("a.conv-row").first().click();
    await expect(threadB.locator(".msg", { hasText: "one o'clock" })).toBeVisible();
    await expect(threadB.getByText("this will vanish")).toHaveCount(0);

    // Seen before a reload, gone once you leave.
    await threadA.getByRole("textbox").fill("gone on reload");
    await threadA.getByRole("button", { name: "Send message" }).click();
    await expect(threadB.getByText("gone on reload")).toBeVisible();
    await b.reload();
    await threadB.getByRole("link", { name: "Back to chats" }).click();
    await expect(threadA.getByText("gone on reload")).toHaveCount(0);
    await b.locator("a.conv-row").first().click();
    await expect(threadB.locator(".msg", { hasText: "one o'clock" })).toBeVisible();
    await expect(threadB.getByText("gone on reload")).toHaveCount(0);
    await threadA.getByRole("button", { name: "Chat details" }).click();
    await threadA.getByRole("button", { name: "Turn temp chat off" }).click();
    await expect(threadB.locator(".temp-banner")).toHaveCount(0);

    // Alice shares a note; Bob sees it on his chat list and answers it.
    await a.getByRole("button", { name: /Your note/ }).click();
    await a.getByRole("textbox", { name: "Note" }).fill("at the library");
    await expect(a.getByText("Notes are not end-to-end encrypted.")).toBeVisible();
    await a.getByRole("button", { name: "Share" }).click();
    await expect(a.locator(".note-bubble", { hasText: "at the library" })).toBeVisible();
    await b.goto("/app");
    await expect(b.locator(".note-bubble", { hasText: "at the library" })).toBeVisible();
    if (shots) await b.screenshot({ path: `${shots}/m12c-phone.png` });
    await b.locator("a.people-row__item").click();
    const box2 = b.locator("section.thread:visible").getByRole("textbox");
    await expect(b.locator("section.thread:visible .composer__reply")).toContainText("note “at the library”");
    await box2.pressSequentially("save me a seat");
    await b.locator("section.thread:visible").getByRole("button", { name: "Send message" }).click();
    await expect(threadA.getByText(/↪ “at the library”\s+save me a seat/)).toBeVisible();
    await expect(b.locator("section.thread:visible .composer__reply")).toHaveCount(0);

    // Leaving without sending drops the answer.
    await threadB.getByRole("link", { name: "Back to chats" }).click();
    await b.locator("a.people-row__item").click();
    await expect(threadB.locator(".composer__reply")).toBeVisible();
    await threadB.getByRole("link", { name: "Back to chats" }).click();
    await b.locator("a.conv-row").first().click();
    await expect(threadB.getByRole("textbox")).toBeVisible();
    await expect(threadB.locator(".composer__reply")).toHaveCount(0);
    if (shots) await a.screenshot({ path: `${shots}/m12c-desktop.png` });

    // The app can be installed, and Settings offers notifications.
    expect((await a.request.get("/manifest.webmanifest")).status()).toBe(200);
    await b.goto("/app/settings/notifications");
    await expect(b.getByRole("checkbox", { name: /Notifications/ })).toBeVisible();
    await expect.poll(() => b.evaluate(async () => !!(await navigator.serviceWorker.getRegistration()))).toBe(true);
    if (shots) await b.screenshot({ path: `${shots}/m14-profile.png`, fullPage: true });
    await b.goto("/app");
    await b.locator("a.conv-row").first().click();

    // Alice hides last seen: Bob no longer sees her status, nor she his.
    await a.goto("/app/settings/privacy");
    const toggle = a.getByRole("checkbox", { name: /Online and last seen/ });
    await expect(toggle).toBeChecked();
    await toggle.click();
    await expect(toggle).not.toBeChecked();
    if (shots) await a.screenshot({ path: `${shots}/m12b-settings.png`, fullPage: true });
    await expect(b.locator("section.thread:visible .thread__handle")).toHaveText(`@${A.username}`);
    await a.goto(`/app/c/${conv}`);
    await expect(a.locator("section.thread:visible .thread__handle")).toHaveText(`@${B.username}`);

    await ctxA.close();
    await ctxB.close();
  });
});
