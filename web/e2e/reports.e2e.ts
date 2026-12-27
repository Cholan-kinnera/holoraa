import fs from "node:fs";
import path from "node:path";

import { devices, expect, test } from "@playwright/test";
import { createAcceptedConversation, LocalTestStack, signInAndOnboard } from "./helpers/stack";

test.describe("M20a: reports", () => {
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

  test("a report shows the owner only what was ticked, and nobody else can open it", async ({ browser }) => {
    const shots = process.env.E2E_SHOTS_DIR;
    const ctxA = await browser.newContext({ ...devices["Pixel 7"], baseURL: stack.webUrl });
    const ctxB = await browser.newContext({ baseURL: stack.webUrl });
    const ctxO = await browser.newContext({ baseURL: stack.webUrl, viewport: { width: 1280, height: 800 } });
    const [a, b, o] = [await ctxA.newPage(), await ctxB.newPage(), await ctxO.newPage()];
    const s = Date.now().toString(36);
    const A = { email: `rep-a-${s}@example.test`, username: `rep_a_${s}`, displayName: "Alice Safe" };
    const B = { email: `rep-b-${s}@example.test`, username: `rep_b_${s}`, displayName: "Bob Safe" };
    const O = { email: `rep-o-${s}@example.test`, username: `rep_o_${s}`, displayName: "Owner Safe" };
    await signInAndOnboard(stack, o, O);

    // The owner copies the account ID from settings into the server's settings.
    await o.goto("/app/reports");
    await expect(o.getByRole("heading", { name: "Reports" })).toHaveCount(0);
    await o.goto("/app/settings/account");
    const ownerId = await o.locator(".account-id code").innerText();
    await stack.stopApi();
    stack.setApiEnv({ HOLORAA_OWNER_USER_ID: ownerId });
    await stack.startApi();

    await signInAndOnboard(stack, a, A);
    await signInAndOnboard(stack, b, B);
    const conv = await createAcceptedConversation(stack, ctxA, ctxB, A.username, B.username);
    await a.goto(`/app/c/${conv}`);
    await b.goto(`/app/c/${conv}`);
    const threadA = a.locator("section.thread:visible");
    const threadB = b.locator("section.thread:visible");
    for (const text of ["a private word", "you are horrible"]) {
      await threadB.getByRole("textbox").fill(text);
      await threadB.getByRole("button", { name: "Send message" }).click();
      await expect(threadA.getByText(text)).toBeVisible();
    }

    // Alice reports one message from its menu. It is ticked, the other is not.
    await threadA.getByText("you are horrible").tap();
    await threadA.getByRole("button", { name: "Message options" }).last().click();
    await threadA.getByRole("button", { name: "Report" }).click();
    const dialog = a.getByRole("dialog", { name: "Report", exact: true });
    await expect(dialog.getByRole("checkbox", { name: /you are horrible/ })).toBeChecked();
    await expect(dialog.getByRole("checkbox", { name: /a private word/ })).not.toBeChecked();
    await expect(dialog.getByText(/Holoraa will be able to read the messages you tick/)).toBeVisible();
    await dialog.getByRole("button", { name: "Send report" }).click();
    await expect(dialog.getByRole("alert")).toHaveText("Choose a reason.");
    await dialog.getByRole("radio", { name: "Harassment or bullying" }).check();
    await dialog.getByRole("textbox").fill("Please look at this");
    if (shots) await a.screenshot({ path: `${shots}/m20a-form-phone.png` });
    await dialog.getByRole("button", { name: "Send report" }).click();
    const sent = a.getByRole("dialog", { name: "Report sent" });
    if (shots) await sent.waitFor().then(() => a.screenshot({ path: `${shots}/m20a-sent-phone.png` }));
    await sent.getByRole("button", { name: `Block @${B.username}` }).click();
    await expect(sent).toHaveCount(0);

    // The owner gets an email that says nothing about it, and reads the report.
    const mails = () =>
      fs
        .readdirSync(stack.mailOutboxDir)
        .map((f) => fs.readFileSync(path.join(stack.mailOutboxDir, f), "utf8"))
        .filter((m) => m.includes("New report"));
    // An earlier run within the hour keeps this one quiet: the database is shared.
    for (const mail of mails()) expect(mail).not.toMatch(/horrible|private word|rep_[ab]_/);
    await o.goto("/app/reports");
    const card = o.locator(".report", { hasText: `@${B.username}` });
    await expect(card).toContainText("Harassment or bullying");
    await expect(card).toContainText(`from @${A.username}`);
    await expect(card).toContainText("Please look at this");
    await expect(card).toContainText("you are horrible");
    await expect(o.getByText("a private word")).toHaveCount(0);
    if (shots) await o.screenshot({ path: `${shots}/m20a-owner.png` });
    await card.getByRole("button", { name: "Mark as handled" }).click();
    await expect(card.getByText("Handled")).toBeVisible();

    // For everyone else the page doesn't exist.
    await b.goto("/app/reports");
    await expect(b.getByRole("heading", { name: "Reports" })).toHaveCount(0);
    await expect(b.locator(".report")).toHaveCount(0);

    // From a profile there are no messages to show, only the reason.
    await o.goto("/app/reports");
    await card.getByRole("button", { name: `@${B.username}` }).click();
    await o.getByRole("dialog").getByRole("button", { name: "Report" }).click();
    const plain = o.getByRole("dialog", { name: "Report", exact: true });
    await expect(plain.getByRole("checkbox")).toHaveCount(0);
    if (shots) {
      await o.waitForTimeout(300); // it has slid in
      await o.screenshot({ path: `${shots}/m20a-form-desktop.png` });
    }
    await o.keyboard.press("Escape"); // back to the profile, not out of it
    const profile = o.getByRole("dialog", { name: B.displayName });
    await expect(profile.getByRole("button", { name: "Report" })).toBeFocused();
    await profile.getByRole("button", { name: "Report" }).click();
    await plain.getByRole("radio", { name: "Spam or a scam" }).check();
    await plain.getByRole("button", { name: "Send report" }).click();
    await o.getByRole("button", { name: `Block @${B.username}` }).click();
    await expect(profile.getByText(`@${B.username} is blocked.`)).toBeVisible();
  });
});
