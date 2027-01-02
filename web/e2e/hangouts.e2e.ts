import { devices, expect, test, type Page } from "@playwright/test";

import { createAcceptedConversation, LocalTestStack, signInAndOnboard } from "./helpers/stack";

test.use({
  launchOptions: {
    args: ["--use-fake-device-for-media-stream", "--use-fake-ui-for-media-stream", "--autoplay-policy=no-user-gesture-required"],
  },
});

const trackPeers = () => {
  const Native = window.RTCPeerConnection;
  const peers: RTCPeerConnection[] = [];
  Object.assign(window, { __peers: peers });
  window.RTCPeerConnection = class extends Native {
    constructor(config?: RTCConfiguration) {
      super(config);
      peers.push(this);
    }
  };
};

/** How many open connections are receiving both voice and picture. */
const receiving = (page: Page) =>
  page.evaluate(async () => {
    let n = 0;
    for (const pc of (window as unknown as { __peers: RTCPeerConnection[] }).__peers) {
      if (pc.connectionState !== "connected") continue;
      const kinds = new Set<string>();
      (await pc.getStats()).forEach((s) => {
        if (s.type === "inbound-rtp" && s.bytesReceived > 0) kinds.add(s.kind);
      });
      if (kinds.has("audio") && kinds.has("video")) n++;
    }
    return n;
  });

test.describe("M22b: hangouts", () => {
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

  test("three people hang out in a group and leave", async ({ browser }) => {
    test.setTimeout(180_000);
    const shots = process.env.E2E_SHOTS_DIR;
    const options = { baseURL: stack.webUrl, permissions: ["microphone", "camera"] };
    const ctxA = await browser.newContext({ ...devices["Pixel 7"], ...options });
    const ctxB = await browser.newContext({ ...options, viewport: { width: 1280, height: 800 } });
    const ctxC = await browser.newContext(options);
    for (const ctx of [ctxA, ctxB, ctxC]) await ctx.addInitScript(trackPeers);
    const [a, b, c] = [await ctxA.newPage(), await ctxB.newPage(), await ctxC.newPage()];
    const s = Date.now().toString(36);
    const user = (k: string, name: string) => ({ email: `hang-${k}-${s}@example.test`, username: `hang_${k}_${s}`, displayName: name });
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
    await create.getByRole("button", { name: "Create group" }).click();
    await a.waitForURL(/\/app\/c\//);
    const url = new URL(a.url()).pathname;
    for (const p of [b, c]) await p.goto(url);
    const thread = (p: Page) => p.locator("section.thread:visible");
    for (const p of [a, b, c]) {
      await expect(p.locator('section.thread:visible[data-connection-state="CONNECTED"]')).toBeVisible();
      await expect(thread(p).getByRole("heading", { name: "Weekend plan" })).toBeVisible();
    }

    const room = (p: Page) => p.getByRole("dialog", { name: "Hangout in Weekend plan" });

    // Ana starts it. The others are told, and nothing rings.
    await thread(a).getByRole("button", { name: "Hangout", exact: true }).click();
    await room(a).getByRole("button", { name: "Camera on" }).click();
    await expect.poll(() => room(a).locator("video.hangout-preview").evaluate((v: HTMLVideoElement) => v.videoWidth)).toBeGreaterThan(0);
    if (shots) await a.screenshot({ path: `${shots}/m22b-join-phone.png` });
    await room(a).getByRole("button", { name: "Join", exact: true }).click();
    await expect(room(a)).toContainText("Just you so far");
    await expect(thread(b).locator(".hangout-bar")).toContainText("Ana is hanging out");
    if (shots) await b.screenshot({ path: `${shots}/m22b-bar-desktop.png` });

    for (const p of [b, c]) {
      await thread(p).locator(".hangout-bar").getByRole("button", { name: "Join" }).click();
      await room(p).getByRole("button", { name: "Camera on" }).click();
      await room(p).getByRole("button", { name: p === b ? "Join muted" : "Join", exact: true }).click();
    }
    for (const p of [a, b, c]) {
      await expect(room(p)).toContainText("3 here");
      // Muted people still send packets, so every pair carries both.
      await expect.poll(() => receiving(p), { timeout: 30_000 }).toBe(2);
    }
    await expect(room(b).getByRole("button", { name: "Unmute" })).toBeVisible();
    if (shots) {
      await a.screenshot({ path: `${shots}/m22b-room-phone.png` });
      await b.screenshot({ path: `${shots}/m22b-room-desktop.png` });
    }

    // Shrunk, the chat is usable and the hangout carries on.
    await room(b).getByRole("button", { name: "Shrink" }).click();
    await thread(b).getByRole("textbox").fill("still here");
    await thread(b).getByRole("button", { name: "Send message" }).click();
    await expect(b.locator(".call-bar")).toContainText("3 here · camera on");
    await expect(thread(b).locator(".hangout-bar")).toHaveCount(0);
    if (shots) await b.screenshot({ path: `${shots}/m22b-shrunk-desktop.png` });

    await room(c).getByRole("button", { name: "Leave" }).click();
    await expect(room(c)).toHaveCount(0);
    await expect(room(a)).toContainText("2 here");
    await expect(thread(c).locator(".hangout-bar")).toContainText("Ana and Bala are hanging out");

    await room(a).getByRole("button", { name: "Leave" }).click();
    await b.locator(".call-bar").getByRole("button", { name: "Leave" }).click();
    await expect(thread(c).locator(".hangout-bar")).toHaveCount(0);
  });
});
