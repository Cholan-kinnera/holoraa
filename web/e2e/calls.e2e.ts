import { devices, expect, test, type Page } from "@playwright/test";
import { createAcceptedConversation, LocalTestStack, signInAndOnboard } from "./helpers/stack";

test.use({
  launchOptions: {
    args: ["--use-fake-device-for-media-stream", "--use-fake-ui-for-media-stream", "--autoplay-policy=no-user-gesture-required"],
  },
});

/** Keeps every peer connection reachable, so the test can read its stats. */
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

const inboundBytes = (page: Page, kind: "audio" | "video") =>
  page.evaluate(async (kind) => {
    let bytes = 0;
    for (const pc of (window as unknown as { __peers: RTCPeerConnection[] }).__peers) {
      (await pc.getStats()).forEach((s) => {
        if (s.type === "inbound-rtp" && s.kind === kind) bytes += s.bytesReceived;
      });
    }
    return bytes;
  }, kind);

const voiceSettings = (page: Page) =>
  page.evaluate(async () => {
    let settings = "";
    for (const pc of (window as unknown as { __peers: RTCPeerConnection[] }).__peers) {
      const stats = await pc.getStats();
      stats.forEach((s) => {
        if (s.type === "outbound-rtp" && s.kind === "audio") settings = stats.get(s.codecId)?.sdpFmtpLine ?? "";
      });
    }
    return settings;
  });

/** The average packet size in each of four half seconds of the test's beeping microphone. */
const voiceSizes = (page: Page) =>
  page.evaluate(async () => {
    const pc = (window as unknown as { __peers: RTCPeerConnection[] }).__peers.at(-1)!;
    const look = async () => {
      let at = { bytes: 0, packets: 0 };
      (await pc.getStats()).forEach((s) => {
        if (s.type === "outbound-rtp" && s.kind === "audio") at = { bytes: s.bytesSent, packets: s.packetsSent };
      });
      return at;
    };
    const sizes = new Set<number>();
    let before = await look();
    for (let i = 0; i < 4; i += 1) {
      await new Promise((r) => setTimeout(r, 500));
      const now = await look();
      sizes.add((now.bytes - before.bytes) / (now.packets - before.packets));
      before = now;
    }
    return [...sizes];
  });

test.describe("M17a: voice calls", () => {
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

  test("call, accept, talk, video, screen share, mute, hang up; decline; missed call", async ({ browser }) => {
    test.setTimeout(150_000);
    const shots = process.env.E2E_SHOTS_DIR;
    const options = { baseURL: stack.webUrl, permissions: ["microphone", "camera"] };
    const ctxA = await browser.newContext({ ...options, viewport: { width: 1280, height: 800 } });
    const ctxB = await browser.newContext({ ...devices["Pixel 7"], ...options, viewport: { width: 360, height: 740 } });
    await ctxA.addInitScript(trackPeers);
    await ctxB.addInitScript(trackPeers);
    const a = await ctxA.newPage();
    const b = await ctxB.newPage();
    const s = Date.now().toString(36);
    const A = { email: `calls-a-${s}@example.test`, username: `calls_a_${s}`, displayName: "Alice Calls" };
    const B = { email: `calls-b-${s}@example.test`, username: `calls_b_${s}`, displayName: "Bob Calls" };
    await signInAndOnboard(stack, a, A);
    await signInAndOnboard(stack, b, B);
    const conv = await createAcceptedConversation(stack, ctxA, ctxB, A.username, B.username);
    await a.goto(`/app/c/${conv}`);
    await b.goto(`/app/c/${conv}`);
    for (const page of [a, b]) {
      await expect(page.locator('section.thread:visible[data-connection-state="CONNECTED"]')).toBeVisible();
    }

    const call = a.getByRole("button", { name: `Call ${B.displayName}`, exact: true });
    const barA = a.locator(".call-bar, .call-screen[aria-label^='Call with']");
    const barB = b.locator(".call-bar, .call-screen[aria-label^='Call with']");
    const incoming = b.getByRole("dialog", { name: A.displayName, exact: true });

    await call.click();
    await expect(barA).toContainText("Ringing");
    await expect(incoming).toBeVisible();
    if (shots) {
      await a.screenshot({ path: `${shots}/m17a-ringing-desktop.png` });
      await b.waitForTimeout(600); // let the dialog paint
      await b.screenshot({ path: `${shots}/m17a-incoming-phone.png` });
    }
    await incoming.getByRole("button", { name: "Accept" }).click();
    for (const bar of [barA, barB]) await expect(bar.locator(".call__timer")).toHaveText(/0:0[1-9]/);
    for (const page of [a, b]) await expect.poll(() => inboundBytes(page, "audio")).toBeGreaterThan(0);

    // The same six pictures on both screens, and voice packets of one size.
    const codes = await Promise.all([barA, barB].map((bar) => bar.getByRole("list", { name: "Check code" }).getByRole("listitem").allInnerTexts()));
    expect(codes[0]).toHaveLength(6);
    expect(codes[1]).toEqual(codes[0]);
    for (const page of [a, b]) expect(await voiceSettings(page)).toMatch(/cbr=1/);
    for (const page of [a, b]) expect(await voiceSizes(page)).toHaveLength(1);
    if (shots) {
      await a.screenshot({ path: `${shots}/m20b-code-desktop.png` });
      await b.screenshot({ path: `${shots}/m20b-code-phone.png` });
    }
    // Sideways, everything still fits.
    await b.setViewportSize({ width: 640, height: 320 });
    await expect(b.getByRole("list", { name: "Check code" })).toBeInViewport({ ratio: 1 });
    await expect(barB.getByRole("button", { name: "End", exact: true })).toBeInViewport({ ratio: 1 });
    if (shots) await b.screenshot({ path: `${shots}/m20b-code-sideways.png` });
    await b.setViewportSize({ width: 360, height: 740 });

    // Camera: each side sees the other; then a shared screen in its place.
    const picture = (bar: typeof barA, from: string) => bar.getByLabel(`Video from ${from}`);
    const playing = (bar: typeof barA, from: string) =>
      expect.poll(() => picture(bar, from).evaluate((v: HTMLVideoElement) => v.videoWidth)).toBeGreaterThan(0);
    await barA.getByRole("button", { name: "Camera", exact: true }).click();
    await playing(barB, A.displayName);
    await barB.getByRole("button", { name: "Camera", exact: true }).click();
    await playing(barA, B.displayName);
    for (const page of [a, b]) await expect.poll(() => inboundBytes(page, "video")).toBeGreaterThan(0);
    await expect(barB.getByRole("button", { name: "Flip" })).toBeVisible();
    await expect(barB.getByRole("button", { name: "Share screen" })).toBeHidden(); // phones only watch
    if (shots) {
      await a.screenshot({ path: `${shots}/m17b-video-desktop.png` });
      await b.screenshot({ path: `${shots}/m17b-video-phone.png` });
    }
    await barA.getByRole("button", { name: "Share screen" }).click();
    await expect(barA).toContainText("You are sharing your screen");
    await playing(barB, A.displayName);
    if (shots) {
      await a.screenshot({ path: `${shots}/m17b-sharing-desktop.png` });
      await b.screenshot({ path: `${shots}/m17b-sharing-phone.png` });
    }
    await barA.getByRole("button", { name: "Stop sharing" }).click();
    await expect(picture(barB, A.displayName)).toBeHidden();
    // Shrinking never hides that the camera is on.
    await barB.getByRole("button", { name: "Shrink" }).click();
    await expect(barB).toContainText("Your camera is on");
    if (shots) await b.screenshot({ path: `${shots}/m19c-small-phone.png` });
    // Nor does the smallest phone: the sign and the buttons stay inside the bar.
    const phone = b.viewportSize()!;
    await b.setViewportSize({ width: 320, height: 640 });
    const bar = (await barB.boundingBox())!;
    for (const part of [barB.locator(".call-bar__sharing"), barB.getByRole("button", { name: "End", exact: true })]) {
      const box = (await part.boundingBox())!;
      expect(box.width).toBeGreaterThan(20);
      expect(box.x + box.width).toBeLessThanOrEqual(bar.x + bar.width);
      expect(box.y + box.height).toBeLessThanOrEqual(bar.y + bar.height);
    }
    if (shots) await b.screenshot({ path: `${shots}/m19i-call-320.png` });
    await b.setViewportSize(phone);
    await barB.getByRole("button", { name: "More" }).click();
    await barB.getByRole("button", { name: "Camera off" }).click();
    await expect(picture(barA, B.displayName)).toBeHidden();

    await barA.getByRole("button", { name: "Mute" }).click();
    await expect(barA.getByRole("button", { name: "Unmute" })).toHaveAttribute("aria-pressed", "true");
    // Shrunk, it keeps the essentials and stays while moving around the app.
    await barA.getByRole("button", { name: "Shrink" }).click();
    await expect(barA.getByRole("button", { name: "Camera", exact: true })).toHaveCount(0);
    await expect(barA.getByRole("button", { name: "End", exact: true })).toBeVisible();
    await a.locator('a[href="/app/notifications"]:visible').first().click();
    await a.waitForURL(/\/app\/notifications$/);
    await expect(barA.locator(".call__timer")).toBeVisible();
    if (shots) {
      await a.screenshot({ path: `${shots}/m17a-active-desktop.png` });
      await b.screenshot({ path: `${shots}/m17a-active-phone.png` });
    }
    // Its name leads back to the chat.
    if (shots) await a.screenshot({ path: `${shots}/m19c-small-desktop.png` });
    await barA.getByRole("link", { name: B.displayName }).click();
    await a.waitForURL(new RegExp(`/app/c/${conv}$`));
    await expect(barA.locator(".call__timer")).toBeVisible();
    await barA.getByRole("button", { name: "End", exact: true }).click();
    await expect(barA).toBeHidden();
    await expect(barB).toContainText("Call ended");

    // An empty chat shows its greeting instead of lines, so say something first.
    await a.getByRole("textbox", { name: /Message/ }).fill("good talk");
    await a.getByRole("textbox", { name: /Message/ }).press("Enter");
    const linesA = a.locator("section.thread:visible .thread-event");
    const linesB = b.locator("section.thread:visible .thread-event");
    for (const lines of [linesA, linesB]) await expect(lines).toContainText(/Call, \d+ sec/);
    await call.click();
    await incoming.getByRole("button", { name: "Decline" }).click();
    await expect(barA).toContainText("Call declined");
    await expect(barA).toBeHidden();

    // Cancelled before an answer: a missed call for Bob.
    await call.click();
    await expect(incoming).toBeVisible();
    await barA.getByRole("button", { name: "End", exact: true }).click();
    await expect(incoming).toBeHidden();
    await expect(linesA).toHaveText([/Call, /, /Call declined/, /No answer.*Call again/]);
    await expect(linesB).toHaveText([/Call, /, /You declined a call/, /Missed call from Alice Calls.*Call back/]);
    if (shots) {
      await a.screenshot({ path: `${shots}/m19c-lines-desktop.png` });
      await b.screenshot({ path: `${shots}/m19c-lines-phone.png` });
    }
    await expect(barA).toBeHidden();

    // A video call: the caller's camera comes on, the other person's does not.
    await a.getByRole("button", { name: `Video call ${B.displayName}` }).click();
    await expect(barA).toContainText("Ringing");
    await expect(barA.getByLabel("What you are showing")).toBeVisible(); // my own camera while it rings
    if (shots) {
      await a.waitForTimeout(600); // let the first frame paint
      await a.screenshot({ path: `${shots}/m19h-video-ringing-desktop.png` });
    }
    await incoming.getByRole("button", { name: "Accept" }).click();
    await expect(barA.getByRole("button", { name: "Camera off" })).toBeVisible();
    await expect(barB.locator("video").first()).toBeVisible();
    await expect(barB.getByRole("button", { name: "Camera", exact: true })).toBeVisible();
    if (shots) await b.screenshot({ path: `${shots}/m19f-video-phone.png` });
    await barA.getByRole("button", { name: "End", exact: true }).click();
    await expect(barB).toBeHidden();
    if (shots) {
      await a.screenshot({ path: `${shots}/m19f-desktop.png` });
      await b.screenshot({ path: `${shots}/m19f-phone.png` });
    }
    await b.reload(); // back to the last missed call's line
    await linesB.last().getByRole("button", { name: "Call back" }).click();
    await expect(barB).toContainText("Ringing");
    await barB.getByRole("button", { name: "End", exact: true }).click();
    await b.goto("/app/notifications");
    await expect(b.getByText("called you (missed call)")).toBeVisible();
    if (shots) await b.screenshot({ path: `${shots}/m17a-missed-phone.png` });
    await b.goto("/app/settings/notifications");
    const tones = b.getByRole("radiogroup", { name: "Ringtone" }).getByRole("radio");
    await tones.last().click({ force: true });
    await expect(tones.last()).toBeChecked();
    await b.reload();
    await expect(tones.last()).toBeChecked();
    if (shots) await b.screenshot({ path: `${shots}/m17a-ringtone-phone.png` });

    await ctxA.close();
    await ctxB.close();
  });
});
