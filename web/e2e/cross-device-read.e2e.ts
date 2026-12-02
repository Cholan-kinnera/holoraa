import { expect, test, type BrowserContext, type Locator, type Page } from "@playwright/test";
import {
  createAcceptedConversation,
  LocalTestStack,
  signInAndOnboard,
  signInExisting,
} from "./helpers/stack";

// P0.3 Slice E: read progress follows the reader across their own devices, and only the
// reader's own devices. Alice has two independent sessions ("laptop" and "phone"); Bob is
// the peer who sends messages and watches his read ticks.
test.describe("P0.3 Slice E: Cross-device read synchronization", () => {
  let stack: LocalTestStack;
  let ctxLaptop: BrowserContext;
  let ctxPhone: BrowserContext;
  let ctxBob: BrowserContext;
  let laptop: Page;
  let phone: Page;
  let bobPage: Page;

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

  test.beforeEach(async ({ browser }) => {
    ctxLaptop = await browser.newContext({ baseURL: stack.webUrl });
    ctxPhone = await browser.newContext({ baseURL: stack.webUrl });
    ctxBob = await browser.newContext({ baseURL: stack.webUrl });
    laptop = await ctxLaptop.newPage();
    phone = await ctxPhone.newPage();
    bobPage = await ctxBob.newPage();
  });

  test.afterEach(async () => {
    await ctxLaptop.close();
    await ctxPhone.close();
    await ctxBob.close();
  });

  test("reading on one device clears the other live, with receipts on and off, and an offline device catches up", async () => {
    const suffix = `${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`;
    const alice = {
      email: `e2e-xd-a-${suffix}@example.test`,
      username: `e2e_xda_${suffix}`.slice(0, 32),
      displayName: "Alice XDevice",
    };
    const bob = {
      email: `e2e-xd-b-${suffix}@example.test`,
      username: `e2e_xdb_${suffix}`.slice(0, 32),
      displayName: "Bob XDevice",
    };

    // 1. Alice signs in on two devices (two sessions); Bob on his own.
    await signInAndOnboard(stack, laptop, alice);
    stack.clearOtpRateLimits();
    await signInExisting(stack, phone, alice.email);
    await signInAndOnboard(stack, bobPage, bob);

    const conversationId = await createAcceptedConversation(stack, ctxLaptop, ctxBob, alice.username, bob.username);

    const row = (page: Page): Locator => page.locator(`a.conv-row[href="/app/c/${conversationId}"]`);
    const badge = (page: Page): Locator => row(page).locator(".conv-row__badge");

    // Bob sits in the conversation; both of Alice's devices sit on the inbox, not reading it.
    await bobPage.goto(`/app/c/${conversationId}`);
    const threadBob = bobPage.locator(`section[data-conversation-id="${conversationId}"]:visible`);
    await expect(threadBob).toHaveAttribute("data-connection-state", "CONNECTED");
    await laptop.goto("/app");
    await phone.goto("/app");
    await expect(row(laptop)).toBeVisible();
    await expect(row(phone)).toBeVisible();

    const sendFromBob = async (text: string) => {
      await threadBob.getByPlaceholder(`Message ${alice.displayName}`).fill(text);
      await threadBob.getByRole("button", { name: "Send message" }).click();
      await expect(threadBob.locator("ol.thread__list")).toContainText(text);
    };
    const bobLastStatus = threadBob.locator("p.msg-group__meta .msg-status").last();

    // 2. Receipts ON. Two unread on both devices; Alice reads on the laptop; the phone clears live
    //    (it never reloads or navigates), and Bob sees the read tick.
    await sendFromBob(`xd-1-${suffix}`);
    await sendFromBob(`xd-2-${suffix}`);
    await expect(badge(laptop)).toHaveText(/2/);
    await expect(badge(phone)).toHaveText(/2/);

    await row(laptop).click();
    await expect(laptop.locator(`section[data-conversation-id="${conversationId}"]:visible`)).toContainText(`xd-2-${suffix}`);
    await expect(badge(phone)).toHaveCount(0);
    await expect(bobLastStatus).toHaveAttribute("aria-label", "Read");

    // 3. Receipts OFF. Alice turns read receipts off; she reads on the laptop again; the phone still
    //    syncs, but Bob gets no read tick.
    const api = stack.apiLocalhostUrl;
    const session = await ctxLaptop.request.get(`${api}/v1/auth/session`);
    expect(session.ok()).toBe(true);
    const { csrfToken } = (await session.json()) as { csrfToken: string };
    const patch = await ctxLaptop.request.patch(`${api}/v1/me/settings`, {
      headers: { Origin: stack.webUrl, "X-CSRF-Token": csrfToken },
      data: { readReceiptsEnabled: false },
    });
    expect(patch.ok()).toBe(true);

    await laptop.goto("/app"); // leave the conversation so the next message is unread
    await expect(row(laptop)).toBeVisible();
    await sendFromBob(`xd-3-${suffix}`);
    await expect(badge(laptop)).toHaveText(/1/);
    await expect(badge(phone)).toHaveText(/1/);

    await row(laptop).click();
    await expect(laptop.locator(`section[data-conversation-id="${conversationId}"]:visible`)).toContainText(`xd-3-${suffix}`);
    await expect(badge(phone)).toHaveCount(0);
    await bobPage.waitForTimeout(750); // a leaked read event would have arrived by now
    await expect(bobLastStatus).not.toHaveAttribute("aria-label", "Read");

    // 4. An offline device catches up. Both are unread again, the phone drops offline, the laptop
    //    reads. The phone is stale while offline and corrects itself when it reconnects.
    await laptop.goto("/app");
    await expect(row(laptop)).toBeVisible();
    await sendFromBob(`xd-4-${suffix}`);
    await expect(badge(laptop)).toHaveText(/1/);
    await expect(badge(phone)).toHaveText(/1/);

    await ctxPhone.setOffline(true);
    await row(laptop).click();
    await expect(laptop.locator(`section[data-conversation-id="${conversationId}"]:visible`)).toContainText(`xd-4-${suffix}`);
    await laptop.waitForTimeout(500);
    await expect(badge(phone)).toHaveText(/1/); // offline: nothing could reach it

    await ctxPhone.setOffline(false);
    await expect(badge(phone)).toHaveCount(0, { timeout: 30_000 });
  });
});
