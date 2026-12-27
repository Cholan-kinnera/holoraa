import { expect, test, type BrowserContext, type Page } from "@playwright/test";
import {
  createAcceptedConversation,
  LocalTestStack,
  signInAndOnboard,
} from "./helpers/stack";

test.describe("P0.3 Slice C: Offline message catch-up on reconnect", () => {
  let stack: LocalTestStack;
  let ctxA: BrowserContext;
  let ctxB: BrowserContext;
  let pageA: Page;
  let pageB: Page;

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
    ctxA = await browser.newContext({ baseURL: stack.webUrl });
    ctxB = await browser.newContext({ baseURL: stack.webUrl });
    pageA = await ctxA.newPage();
    pageB = await ctxB.newPage();
  });

  test.afterEach(async () => {
    await ctxA.setOffline(false).catch(() => {});
    await ctxA.close();
    await ctxB.close();
  });

  test("catches up missed messages chronologically without duplicates after reconnect", async () => {
    const suffix = `${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`;
    const userA = {
      email: `e2e-catchup-a-${suffix}@example.test`,
      username: `e2e_ca_${suffix}`.slice(0, 32),
      displayName: "Alice Catchup",
    };
    const userB = {
      email: `e2e-catchup-b-${suffix}@example.test`,
      username: `e2e_cb_${suffix}`.slice(0, 32),
      displayName: "Bob Catchup",
    };

    await signInAndOnboard(stack, pageA, userA);
    await signInAndOnboard(stack, pageB, userB);

    const conversationId = await createAcceptedConversation(
      stack,
      ctxA,
      ctxB,
      userA.username,
      userB.username,
    );

    await pageA.goto(`/app/c/${conversationId}`);
    await pageB.goto(`/app/c/${conversationId}`);

    const threadA = pageA.locator(`section[data-conversation-id="${conversationId}"]:visible`);
    const threadB = pageB.locator(`section[data-conversation-id="${conversationId}"]:visible`);

    await expect(threadA).toHaveAttribute("data-connection-state", "CONNECTED");
    await expect(threadB).toHaveAttribute("data-connection-state", "CONNECTED");

    // 1. Initial live message while both users are connected.
    const msg1 = `catchup-1-online-${suffix}`;
    await threadA.getByPlaceholder(`Message ${userB.displayName}`).fill(msg1);
    await threadA.getByRole("button", { name: "Send message" }).click();
    await expect(threadB.locator("ol.thread__list")).toContainText(msg1);

    // 2. Take Alice offline while keeping the API restarted for Bob to send missed messages.
    // The server goes first: offline, its goodbye could be lost, and only the slower heartbeat would notice.
    await stack.stopApi();
    await ctxA.setOffline(true);
    await expect(threadA).not.toHaveAttribute("data-connection-state", "CONNECTED");
    await expect(threadB).not.toHaveAttribute("data-connection-state", "CONNECTED");

    await stack.startApi();
    await expect(threadB).toHaveAttribute("data-connection-state", "CONNECTED", { timeout: 25_000 });
    await expect(threadA).not.toHaveAttribute("data-connection-state", "CONNECTED");

    // 3. Bob sends three messages while Alice is offline.
    const missed = [
      `catchup-2-missed-${suffix}`,
      `catchup-3-missed-${suffix}`,
      `catchup-4-missed-${suffix}`,
    ];
    for (const body of missed) {
      await threadB.getByPlaceholder(`Message ${userA.displayName}`).fill(body);
      await threadB.getByRole("button", { name: "Send message" }).click();
      await expect(threadB.locator("ol.thread__list")).toContainText(body);
    }

    // Bob's messages sent while Alice is offline must still show "Sent" (not Delivered/Read).
    const statusLocatorB = threadB.locator(".msg-status").last();
    await expect(statusLocatorB).toHaveAttribute("aria-label", "Sent");
    await expect(threadA.locator("ol.thread__list")).not.toContainText(missed[0]!);

    // 4. Alice comes back online without reloading the page -> automatic catch-up runs.
    await ctxA.setOffline(false);
    await expect(threadA).toHaveAttribute("data-connection-state", "CONNECTED", { timeout: 30_000 });

    for (const body of missed) {
      await expect(threadA.locator("ol.thread__list")).toContainText(body, { timeout: 15_000 });
      await expect(threadA.locator("ol.thread__list p.msg", { hasText: body })).toHaveCount(1);
    }
    await expect(threadA.locator("ol.thread__list p.msg", { hasText: msg1 })).toHaveCount(1);

    // Chronological order on Alice's thread must match [msg1, missed1, missed2, missed3].
    const texts = await threadA.locator("ol.thread__list p.msg").allInnerTexts();
    const expectedOrder = [msg1, ...missed];
    expect(texts).toHaveLength(expectedOrder.length);
    for (let i = 0; i < expectedOrder.length; i += 1) {
      expect(texts[i]).toContain(expectedOrder[i]!);
    }

    // Catch-up fetches trigger explicit sequence-watermark delivery acks for missed incoming messages,
    // transitioning Bob's UI from "Sent" to "Delivered" without falsely marking them "Read".
    await expect(statusLocatorB).toHaveAttribute("aria-label", "Delivered", { timeout: 15_000 });

    // 5. Subsequent live message after catch-up still delivers cleanly in order without duplicates.
    const msg5 = `catchup-5-live-${suffix}`;
    await threadB.getByPlaceholder(`Message ${userA.displayName}`).fill(msg5);
    await threadB.getByRole("button", { name: "Send message" }).click();
    await expect(threadA.locator("ol.thread__list p.msg", { hasText: msg5 })).toHaveCount(1);
    await expect(threadA.locator("ol.thread__list p.msg")).toHaveCount(5);
  });
});

