import { devices, expect, test, type Page } from "@playwright/test";

import { createAcceptedConversation, LocalTestStack, signInAndOnboard, signInExisting } from "./helpers/stack";

test.describe("M21b: groups", () => {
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

  test("three people make, use and leave a group", async ({ browser }) => {
    test.setTimeout(180_000);
    const shots = process.env.E2E_SHOTS_DIR;
    const ctxA = await browser.newContext({ ...devices["Pixel 7"], baseURL: stack.webUrl });
    const ctxB = await browser.newContext({ baseURL: stack.webUrl, viewport: { width: 1280, height: 800 } });
    const ctxC = await browser.newContext({ baseURL: stack.webUrl });
    const [a, b, c] = [await ctxA.newPage(), await ctxB.newPage(), await ctxC.newPage()];
    const s = Date.now().toString(36);
    const user = (k: string, name: string) => ({ email: `grp-${k}-${s}@example.test`, username: `grp_${k}_${s}`, displayName: name });
    const [A, B, C] = [user("a", "Ana"), user("b", "Bala"), user("c", "Chitra")];
    await signInAndOnboard(stack, a, A);
    await signInAndOnboard(stack, b, B);
    await signInAndOnboard(stack, c, C);
    stack.clearOtpRateLimits();
    await createAcceptedConversation(stack, ctxA, ctxB, A.username, B.username);
    await createAcceptedConversation(stack, ctxA, ctxC, A.username, C.username);

    await a.goto("/app");
    await a.getByRole("button", { name: "New group" }).click();
    const create = a.getByRole("dialog", { name: "New group" });
    await create.getByLabel("Group name").fill("Weekend plan");
    await create.getByRole("checkbox", { name: "Bala" }).check();
    await create.getByRole("checkbox", { name: "Chitra" }).check();
    if (shots) await a.screenshot({ path: `${shots}/m21b-new.png` });
    await create.getByRole("button", { name: "Create group" }).click();
    await a.waitForURL(/\/app\/c\//);
    const url = new URL(a.url()).pathname;
    await expect(a.getByText("You, Bala and Chitra are here")).toBeVisible();
    if (shots) await a.screenshot({ path: `${shots}/m21b-hello.png` });

    const thread = (p: Page) => p.locator("section.thread:visible");
    const send = async (p: Page, text: string) => {
      await thread(p).getByRole("textbox").fill(text);
      await thread(p).getByRole("button", { name: "Send message" }).click();
    };

    // The others find the group by its encrypted name.
    for (const p of [b, c]) {
      await p.goto("/app");
      await p.getByRole("link", { name: /Weekend plan/ }).click();
      await expect(thread(p).getByRole("heading", { name: "Weekend plan" })).toBeVisible();
    }

    await send(a, "who is free on Saturday");
    for (const p of [b, c]) await expect(thread(p).getByText("who is free on Saturday")).toBeVisible();
    await expect(thread(b).locator(".msg-sender", { hasText: "Ana" })).toBeVisible();
    await send(b, "me");
    await expect(thread(a).getByText("me", { exact: true })).toBeVisible();
    await expect(thread(a).locator(".msg-sender", { hasText: "Bala" })).toBeVisible();
    // Nobody real is flagged, on the creator's phone or another.
    for (const p of [a, b]) await expect(p.getByText(/signed member list|couldn’t be checked/)).toHaveCount(0);
    await expect(thread(b).locator(".msg-seen")).toContainText("Ana");
    if (shots) {
      await a.screenshot({ path: `${shots}/m21b-thread-phone.png` });
      await b.screenshot({ path: `${shots}/m21b-thread-desktop.png` });
    }

    // Removing someone: they lose the group, the rest carry on.
    await thread(a).getByRole("button", { name: "Chat details" }).click();
    const details = a.getByRole("dialog", { name: "Group details" });
    if (shots) {
      await a.waitForTimeout(500); // it has slid in
      await a.screenshot({ path: `${shots}/m21b-details.png` });
    }
    await details.getByRole("button", { name: /Chitra/ }).click();
    await details.getByRole("button", { name: "Remove from group" }).click();
    await expect(details.getByRole("button", { name: /Chitra/ })).toHaveCount(0);
    await details.getByRole("button", { name: "Done" }).click();
    await expect(c).not.toHaveURL(url);
    await expect(c.getByRole("link", { name: /Weekend plan/ })).toHaveCount(0);

    await send(a, "just us now");
    await expect(thread(b).getByText("just us now")).toBeVisible();

    // Leaving.
    await thread(b).getByRole("button", { name: "Chat details" }).click();
    const bDetails = b.getByRole("dialog", { name: "Group details" });
    await bDetails.getByRole("button", { name: "Leave group" }).click();
    await bDetails.getByRole("button", { name: "Leave", exact: true }).click();
    await b.waitForURL(/\/app$/);
    await expect(b.getByRole("link", { name: /Weekend plan/ })).toHaveCount(0);

    // Someone who left can be added back.
    await thread(a).getByRole("button", { name: "Chat details" }).click();
    await details.getByRole("button", { name: "Add people" }).click();
    await details.getByRole("checkbox", { name: "Bala" }).check();
    await details.getByRole("button", { name: "Add", exact: true }).click();
    await b.getByRole("link", { name: /Invitation to join|Weekend plan/ }).click();
    await b.getByRole("button", { name: "Join" }).click();
    await expect(thread(b).getByRole("heading", { name: "Weekend plan" })).toBeVisible();
    await details.getByRole("button", { name: "Done" }).click();

    // The creator starts over with new keys and can still send.
    await ctxA.clearCookies();
    await a.goto("/sign-in");
    await a.evaluate(() => new Promise((done) => (indexedDB.deleteDatabase("holoraa-e2e").onsuccess = done)));
    await signInExisting(a, A.email);
    await a.goto(url);
    await send(a, "back on a new phone");
    await expect(thread(b).getByText("back on a new phone")).toBeVisible();

    // Their live connections would count against the next test's.
    await Promise.all([ctxA, ctxB, ctxC].map((ctx) => ctx.close()));
  });

  test("someone who hasn't accepted a chat is invited, and reads the name after joining", async ({ browser }) => {
    stack.clearOtpRateLimits();
    // All test browsers share one address, and the first test used up its connection allowance.
    await stack.stopApi();
    await stack.startApi();
    const ctxA = await browser.newContext({ baseURL: stack.webUrl });
    const ctxD = await browser.newContext({ baseURL: stack.webUrl });
    const [a, d] = [await ctxA.newPage(), await ctxD.newPage()];
    const s = Date.now().toString(36);
    const A = { email: `inv-a-${s}@example.test`, username: `inv_a_${s}`, displayName: "Asha" };
    const D = { email: `inv-d-${s}@example.test`, username: `inv_d_${s}`, displayName: "Dev" };
    await signInAndOnboard(stack, a, A);
    await signInAndOnboard(stack, d, D);

    // Only a request from Asha, not accepted by Dev.
    const session = await ctxA.request.get(`${stack.apiLocalhostUrl}/v1/auth/session`);
    const { csrfToken } = (await session.json()) as { csrfToken: string };
    const asked = await ctxA.request.post(`${stack.apiLocalhostUrl}/v1/conversations/direct`, {
      headers: { Origin: stack.webUrl, "X-CSRF-Token": csrfToken },
      data: { targetUsername: D.username },
    });
    expect(asked.ok()).toBe(true);

    await a.goto("/app");
    await a.getByRole("button", { name: "New group" }).click();
    const create = a.getByRole("dialog", { name: "New group" });
    await create.getByLabel("Group name").fill("Book club");
    await create.getByRole("checkbox", { name: "Dev" }).check();
    await create.getByRole("button", { name: "Create group" }).click();
    await a.waitForURL(/\/app\/c\//);
    const thread = (p: Page) => p.locator("section.thread:visible");
    const send = async (text: string) => {
      await thread(a).getByRole("textbox").fill(text);
      await thread(a).getByRole("button", { name: "Send message" }).click();
      await expect(thread(a).getByText(text)).toBeVisible();
    };
    await send("before you joined");

    await d.goto("/app");
    await d.getByRole("link", { name: /Invitation to join/ }).click();
    await expect(d.getByRole("region", { name: "Group invitation" })).toBeVisible();
    await expect(d.getByText("Book club")).toHaveCount(0);
    await d.getByRole("button", { name: "Join" }).click();
    // Asha's open tab seals the name for Dev's phone.
    await expect(thread(d).getByRole("heading", { name: "Book club" })).toBeVisible();
    await send("welcome");
    await expect(thread(d).getByText("welcome")).toBeVisible();
    await expect(d.getByText("before you joined")).toHaveCount(0);
  });
});
