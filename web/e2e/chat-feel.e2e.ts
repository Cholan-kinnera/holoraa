import { expect, test } from "@playwright/test";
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
    const ctxB = await browser.newContext({ baseURL: stack.webUrl, viewport: { width: 390, height: 780 } });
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

    await threadA.getByRole("textbox").pressSequentially("lunch tomorrow?");
    await expect(threadB.locator(".thread__handle")).toHaveText("typing…");
    await a.keyboard.press("Enter");
    await expect(threadB.getByText("lunch tomorrow?")).toBeVisible();
    await expect(threadB.locator(".thread__handle")).toHaveText("online");

    // Bob replies to it: the quote arrives decrypted on both sides.
    await threadB.getByRole("button", { name: "Reply" }).click();
    await threadB.getByRole("textbox").fill("yes, one o'clock");
    await threadB.getByRole("button", { name: "Send message" }).click();
    await expect(threadA.locator(".msg-quote")).toHaveText("lunch tomorrow?");
    await expect(threadB.locator(".msg-quote")).toHaveText("lunch tomorrow?");
    await expect(a.locator("a.conv-row .conv-row__preview")).toHaveText("yes, one o'clock");

    // Alice reacts to the reply; Bob sees it, Alice can take it back.
    await threadA.locator(".msg-row", { hasText: "one o'clock" }).getByRole("button", { name: "React" }).click();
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

    // Alice hides last seen: Bob no longer sees her status, nor she his.
    await a.goto("/app/profile");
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
