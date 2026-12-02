import { expect, test, type BrowserContext, type Page } from "@playwright/test";
import {
  createAcceptedConversation,
  LocalTestStack,
  signInAndOnboard,
} from "./helpers/stack";

test.describe("P0.3 Slice A: Two-browser realtime baseline", () => {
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
    // Independent browser contexts ensure zero shared cookies or storage between users.
    ctxA = await browser.newContext({ baseURL: stack.webUrl });
    ctxB = await browser.newContext({ baseURL: stack.webUrl });
    pageA = await ctxA.newPage();
    pageB = await ctxB.newPage();
  });

  test.afterEach(async () => {
    await ctxA.close();
    await ctxB.close();
  });

  test("delivers sent, delivered, read ticks and recovers across API restart", async () => {
    const suffix = `${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`;
    const userA = {
      email: `e2e-a-${suffix}@example.test`,
      username: `e2e_a_${suffix}`.slice(0, 32),
      displayName: "Alice E2E",
    };
    const userB = {
      email: `e2e-b-${suffix}@example.test`,
      username: `e2e_b_${suffix}`.slice(0, 32),
      displayName: "Bob E2E",
    };

    // 1. Two independent authenticated sessions.
    await signInAndOnboard(stack, pageA, userA);
    await signInAndOnboard(stack, pageB, userB);

    const conversationId = await createAcceptedConversation(stack, ctxA, ctxB, userA.username, userB.username);

    // A opens the conversation; B stays in /app inbox with background socket connected.
    await pageA.goto(`/app/c/${conversationId}`);
    const threadA = pageA.locator(`section[data-conversation-id="${conversationId}"]:visible`);
    await expect(threadA).toHaveAttribute("data-connection-state", "CONNECTED");

    // 2. A sends a message to B via the composer.
    const msg1 = `baseline-msg-1-${suffix}`;
    await threadA.getByPlaceholder(`Message ${userB.displayName}`).fill(msg1);
    await threadA.getByRole("button", { name: "Send message" }).click();

    await expect(threadA.locator("ol.thread__list")).toContainText(msg1);

    // 3. Observe Sent and then Delivered (once B's background socket acknowledges).
    const statusLocatorA = threadA.locator("p.msg-group__meta .msg-status").last();
    await expect(statusLocatorA).toHaveAttribute("aria-label", /^(Sent|Delivered)$/);
    await expect(statusLocatorA).toHaveAttribute("aria-label", "Delivered");

    // 4. B opens the conversation and observe Read state on A.
    await pageB.goto(`/app/c/${conversationId}`);
    const threadB = pageB.locator(`section[data-conversation-id="${conversationId}"]:visible`);
    await expect(threadB).toHaveAttribute("data-connection-state", "CONNECTED");
    await expect(threadB.locator("ol.thread__list")).toContainText(msg1);

    await expect(statusLocatorA).toHaveAttribute("aria-label", "Read");

    // 5. Reconnect and API-restart baseline behaviour.
    await stack.stopApi();

    await expect(threadA).not.toHaveAttribute("data-connection-state", "CONNECTED");
    await expect(threadB).not.toHaveAttribute("data-connection-state", "CONNECTED");

    await stack.startApi();

    await expect(threadA).toHaveAttribute("data-connection-state", "CONNECTED", { timeout: 25_000 });
    await expect(threadB).toHaveAttribute("data-connection-state", "CONNECTED", { timeout: 25_000 });

    // Verify realtime delivery still works after API restart.
    const msg2 = `baseline-msg-2-${suffix}`;
    await threadB.getByPlaceholder(`Message ${userA.displayName}`).fill(msg2);
    await threadB.getByRole("button", { name: "Send message" }).click();

    await expect(threadA.locator("ol.thread__list")).toContainText(msg2);
    const statusLocatorB = threadB.locator("p.msg-group__meta .msg-status").last();
    await expect(statusLocatorB).toHaveAttribute("aria-label", "Read");
  });
});
