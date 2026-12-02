import { expect, test, type BrowserContext, type Page } from "@playwright/test";
import { createAcceptedConversation, LocalTestStack, signInAndOnboard } from "./helpers/stack";
import { TicketFaultProxy } from "./helpers/ticket-proxy";

// P0.3 G-P0.3.3: recovery from ticket rate limiting, end to end. The proxy answers Alice's ticket
// requests with 429 and Retry-After: 3 twice; the browser must wait the server's delay each time,
// ask no more often than that, then connect, and messaging must work. The real limiter's header is
// covered by the Go tests; this proves the browser honours whatever the server sends.
const RETRY_AFTER_SECONDS = 3;
const JITTER_MAX_MS = RETRY_AFTER_SECONDS * 250; // retry-after.ts: spread is 25% of the hint

test.describe("P0.3 G-P0.3.3: ticket rate-limit recovery", () => {
  let stack: LocalTestStack;
  let proxy: TicketFaultProxy;
  let ctxAlice: BrowserContext;
  let ctxBob: BrowserContext;
  let bobPage: Page;

  test.beforeAll(async () => {
    stack = await LocalTestStack.create();
    stack.migrateUp();
    stack.clearOtpRateLimits();
    await stack.startApi();
    proxy = new TicketFaultProxy(stack.apiUrl);
    await proxy.start();
    // The web server reaches the API, for HTTP and for the realtime socket proxy, through the fault proxy.
    stack.setWebEnv({ HOLORAA_API_URL: proxy.url });
    await stack.startWeb();
  });

  test.afterAll(async () => {
    await stack.stopAll();
    await proxy.stop();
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

  test("waits out Retry-After without hammering, then connects and messages", async () => {
    const suffix = `${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`;
    const alice = { email: `e2e-rl-a-${suffix}@example.test`, username: `e2e_rla_${suffix}`.slice(0, 32), displayName: "Alice Limited" };
    const bob = { email: `e2e-rl-b-${suffix}@example.test`, username: `e2e_rlb_${suffix}`.slice(0, 32), displayName: "Bob Limited" };

    const alicePage = await ctxAlice.newPage();
    await signInAndOnboard(stack, alicePage, alice);
    stack.clearOtpRateLimits();
    await signInAndOnboard(stack, bobPage, bob);
    const conversationId = await createAcceptedConversation(stack, ctxAlice, ctxBob, alice.username, bob.username);
    const thread = (page: Page) => page.locator(`section[data-conversation-id="${conversationId}"]:visible`);

    await bobPage.goto(`/app/c/${conversationId}`);
    await expect(thread(bobPage)).toHaveAttribute("data-connection-state", "CONNECTED");

    // Target only Alice's session, so Bob's or any earlier request cannot disturb the count.
    const cookies = await ctxAlice.cookies(stack.webUrl);
    const sessionCookie = cookies.find((c) => c.name.endsWith("holoraa_session") || c.name.includes("session"));
    expect(sessionCookie, "Alice has a session cookie").toBeTruthy();
    proxy.limitNext(sessionCookie!.value, 2, RETRY_AFTER_SECONDS);
    const baseline = proxy.ticketRequests.length;
    const aliceRequests = () => proxy.ticketRequests.slice(baseline).filter((r) => r.targeted);

    // A fresh page load asks for a ticket and is told to wait.
    await alicePage.goto(`/app/c/${conversationId}`);
    await expect.poll(() => aliceRequests().length, { timeout: 15_000 }).toBeGreaterThanOrEqual(1);
    await expect(thread(alicePage)).not.toHaveAttribute("data-connection-state", "CONNECTED");

    // Inside the window the browser must stay quiet: no second request until the hint has elapsed.
    const first = aliceRequests()[0]!;
    await expect.poll(() => Date.now() - first.at, { timeout: 10_000 }).toBeGreaterThanOrEqual(RETRY_AFTER_SECONDS * 1000 - 100);
    expect(aliceRequests().filter((r) => r.at < first.at + RETRY_AFTER_SECONDS * 1000 - 100)).toHaveLength(1);

    // After the limit clears it connects, and messages flow live.
    await expect(thread(alicePage)).toHaveAttribute("data-connection-state", "CONNECTED", { timeout: 20_000 });
    const reqs = aliceRequests();
    expect(reqs.map((r) => r.limited)).toEqual([true, true, false]);
    for (let i = 1; i < reqs.length; i++) {
      const gap = reqs[i]!.at - reqs[i - 1]!.at;
      expect(gap, `gap before request ${i + 1}`).toBeGreaterThanOrEqual(RETRY_AFTER_SECONDS * 1000 - 100);
      expect(gap, `gap before request ${i + 1}`).toBeLessThan(RETRY_AFTER_SECONDS * 1000 + JITTER_MAX_MS + 2500);
    }

    const msg = `rl-live-${suffix}`;
    await thread(bobPage).getByPlaceholder(`Message ${alice.displayName}`).fill(msg);
    await thread(bobPage).getByRole("button", { name: "Send message" }).click();
    await expect(thread(alicePage).locator("ol.thread__list")).toContainText(msg);

    // No retry storm or leftover timer: once connected, no further ticket requests arrive.
    await alicePage.waitForTimeout(RETRY_AFTER_SECONDS * 1000);
    expect(aliceRequests()).toHaveLength(3);
    await expect(thread(alicePage)).toHaveAttribute("data-connection-state", "CONNECTED");
  });
});
