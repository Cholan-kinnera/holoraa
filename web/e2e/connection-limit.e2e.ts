import { expect, test, type BrowserContext, type Page } from "@playwright/test";
import { createAcceptedConversation, LocalTestStack, signInAndOnboard } from "./helpers/stack";

// P0.3 Slice F: a user at the WebSocket connection cap has extra tabs refused, existing tabs keep
// working, and closing a tab frees a slot. The cap is lowered to 2 for this stack.
test.describe("P0.3 Slice F: per-user connection cap", () => {
  let stack: LocalTestStack;
  let ctxAlice: BrowserContext;
  let ctxBob: BrowserContext;
  let bobPage: Page;

  test.beforeAll(async () => {
    stack = await LocalTestStack.create({ HOLORAA_WS_MAX_CONNS_PER_USER: "2" });
    stack.migrateUp();
    stack.clearOtpRateLimits();
    await stack.startApi();
    await stack.startWeb();
  });

  test.afterAll(async () => {
    await stack.stopAll();
  });

  test.beforeEach(async ({ browser }) => {
    ctxAlice = await browser.newContext({ baseURL: stack.webUrl });
    ctxBob = await browser.newContext({ baseURL: stack.webUrl });
    bobPage = await ctxBob.newPage();
  });

  test.afterEach(async () => {
    await ctxAlice.close();
    await ctxBob.close();
  });

  test("a third tab is refused, the first two keep working, and a closed tab frees its slot", async () => {
    const suffix = `${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`;
    const alice = {
      email: `e2e-cap-a-${suffix}@example.test`,
      username: `e2e_capa_${suffix}`.slice(0, 32),
      displayName: "Alice Cap",
    };
    const bob = {
      email: `e2e-cap-b-${suffix}@example.test`,
      username: `e2e_capb_${suffix}`.slice(0, 32),
      displayName: "Bob Cap",
    };

    const tab1 = await ctxAlice.newPage();
    await signInAndOnboard(stack, tab1, alice);
    stack.clearOtpRateLimits();
    await signInAndOnboard(stack, bobPage, bob);
    const conversationId = await createAcceptedConversation(stack, ctxAlice, ctxBob, alice.username, bob.username);

    const thread = (page: Page) => page.locator(`section[data-conversation-id="${conversationId}"]:visible`);

    // Alice fills her two slots; Bob has his own.
    await tab1.goto(`/app/c/${conversationId}`);
    await expect(thread(tab1)).toHaveAttribute("data-connection-state", "CONNECTED");
    const tab2 = await ctxAlice.newPage();
    await tab2.goto(`/app/c/${conversationId}`);
    await expect(thread(tab2)).toHaveAttribute("data-connection-state", "CONNECTED");
    await bobPage.goto(`/app/c/${conversationId}`);
    await expect(thread(bobPage)).toHaveAttribute("data-connection-state", "CONNECTED");

    // A third tab is refused (1013) and waits instead of connecting.
    const tab3 = await ctxAlice.newPage();
    await tab3.goto(`/app/c/${conversationId}`);
    await expect(thread(tab3)).toHaveAttribute("data-connection-state", "RECONNECTING");

    // Nothing was evicted: both original tabs stay connected and still get live messages.
    await expect(thread(tab1)).toHaveAttribute("data-connection-state", "CONNECTED");
    await expect(thread(tab2)).toHaveAttribute("data-connection-state", "CONNECTED");
    const msg = `cap-live-${suffix}`;
    await thread(bobPage).getByPlaceholder(`Message ${alice.displayName}`).fill(msg);
    await thread(bobPage).getByRole("button", { name: "Send message" }).click();
    await expect(thread(tab1).locator("ol.thread__list")).toContainText(msg);
    await expect(thread(tab2).locator("ol.thread__list")).toContainText(msg);

    // Closing a tab frees a slot: a fresh tab connects straight away.
    await tab1.close();
    const tab4 = await ctxAlice.newPage();
    await tab4.goto(`/app/c/${conversationId}`);
    await expect(thread(tab4)).toHaveAttribute("data-connection-state", "CONNECTED");
    await expect(thread(tab2)).toHaveAttribute("data-connection-state", "CONNECTED");
  });
});
