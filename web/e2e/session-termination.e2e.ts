import { expect, test, type BrowserContext, type Page } from "@playwright/test";
import {
  createAcceptedConversation,
  LocalTestStack,
  signInAndOnboard,
  signInExisting,
} from "./helpers/stack";

test.describe("P0.3 Slice B: Session-bound WebSocket termination", () => {
  let stack: LocalTestStack;
  let ctxA1: BrowserContext;
  let ctxA2: BrowserContext;
  let ctxB: BrowserContext;
  let pageA1: Page;
  let pageA2: Page;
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
    ctxA1 = await browser.newContext({ baseURL: stack.webUrl });
    ctxA2 = await browser.newContext({ baseURL: stack.webUrl });
    ctxB = await browser.newContext({ baseURL: stack.webUrl });
    pageA1 = await ctxA1.newPage();
    pageA2 = await ctxA2.newPage();
    pageB = await ctxB.newPage();
  });

  test.afterEach(async () => {
    await ctxA1.close();
    await ctxA2.close();
    await ctxB.close();
  });

  test("sign-out terminates only the logged-out session while sibling session stays connected", async () => {
    const suffix = `${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`;
    const userA = {
      email: `e2e-sb-a-${suffix}@example.test`,
      username: `e2e_sba_${suffix}`.slice(0, 32),
      displayName: "Alice SessionB",
    };
    const userB = {
      email: `e2e-sb-b-${suffix}@example.test`,
      username: `e2e_sbb_${suffix}`.slice(0, 32),
      displayName: "Bob SessionB",
    };

    // 1. Alice signs in on Session 1 (ctxA1) and Session 2 (ctxA2); Bob signs in on ctxB.
    await signInAndOnboard(stack, pageA1, userA);
    stack.clearOtpRateLimits();
    await signInExisting(stack, pageA2, userA.email);
    await signInAndOnboard(stack, pageB, userB);

    const conversationId = await createAcceptedConversation(stack, ctxA1, ctxB, userA.username, userB.username);

    await pageA1.goto(`/app/c/${conversationId}`);
    const threadA1 = pageA1.locator(`section[data-conversation-id="${conversationId}"]:visible`);
    await expect(threadA1).toHaveAttribute("data-connection-state", "CONNECTED");

    await pageA2.goto(`/app/c/${conversationId}`);
    const threadA2 = pageA2.locator(`section[data-conversation-id="${conversationId}"]:visible`);
    await expect(threadA2).toHaveAttribute("data-connection-state", "CONNECTED");

    await pageB.goto(`/app/c/${conversationId}`);
    const threadB = pageB.locator(`section[data-conversation-id="${conversationId}"]:visible`);
    await expect(threadB).toHaveAttribute("data-connection-state", "CONNECTED");

    // 2. Sign out Session 1 from a second tab sharing ctxA1 while pageA1 holds the live WS open.
    const pageA1SignOut = await ctxA1.newPage();
    await pageA1SignOut.goto("/app");
    await pageA1SignOut.getByRole("button", { name: new RegExp(userA.displayName) }).click();
    await pageA1SignOut.getByRole("button", { name: "Sign out" }).click();
    await pageA1SignOut.waitForURL(/\/sign-in/);

    // 3. Session 1's WS must terminate permanently (4401 -> DISCONNECTED / Offline).
    await expect(threadA1).toHaveAttribute("data-connection-state", "DISCONNECTED");
    await expect(threadA1).toContainText("Offline");

    // 4. Alice's sibling session (ctxA2) must remain CONNECTED and receive live messages from Bob.
    await expect(threadA2).toHaveAttribute("data-connection-state", "CONNECTED");

    const msg = `after-logout-msg-${suffix}`;
    await threadB.getByPlaceholder(`Message ${userA.displayName}`).fill(msg);
    await threadB.getByRole("button", { name: "Send message" }).click();

    await expect(threadA2.locator("ol.thread__list")).toContainText(msg);
    await expect(threadA1).not.toContainText(msg);
    const statusB = threadB.locator("p.msg-group__meta .msg-status").last();
    await expect(statusB).toHaveAttribute("aria-label", "Read");
  });
});
