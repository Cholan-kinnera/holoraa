import { readFileSync } from "node:fs";

import { devices, expect, test, type Page } from "@playwright/test";
import { FakeBucket } from "./helpers/bucket";
import { createAcceptedConversation, LocalTestStack, signInAndOnboard } from "./helpers/stack";

test.use({
  launchOptions: {
    args: ["--use-fake-device-for-media-stream", "--use-fake-ui-for-media-stream", "--autoplay-policy=no-user-gesture-required"],
  },
});

const HIDDEN = "Exif\0\0GPS 12.9716N 77.5946E";

/** A real photo that carries a place, as a phone's does. */
async function photoWithPlace(page: Page): Promise<Buffer> {
  const b64 = await page.evaluate(() => {
    const c = document.createElement("canvas");
    c.width = 1600;
    c.height = 1200;
    const g = c.getContext("2d")!;
    const sky = g.createLinearGradient(0, 0, 1600, 1200);
    sky.addColorStop(0, "#f7b267");
    sky.addColorStop(1, "#4d5bb0");
    g.fillStyle = sky;
    g.fillRect(0, 0, 1600, 1200);
    return c.toDataURL("image/jpeg", 0.9).split(",")[1]!;
  });
  const jpeg = Buffer.from(b64, "base64");
  const place = Buffer.from(HIDDEN, "latin1");
  const head = Buffer.from([0xff, 0xe1, 0, place.length + 2]);
  return Buffer.concat([jpeg.subarray(0, 2), head, place, jpeg.subarray(2)]);
}

test.describe("M19e: photos and voice notes", () => {
  let stack: LocalTestStack;
  let bucket: FakeBucket;

  test.beforeAll(async () => {
    bucket = await FakeBucket.start(() => stack.webUrl);
    stack = await LocalTestStack.create(bucket.env);
    stack.migrateUp();
    stack.clearOtpRateLimits();
    await stack.startApi();
    await stack.startWeb();
  });

  test.afterAll(async () => {
    await stack.stopAll();
    bucket.stop();
  });

  test("are encrypted, arrive, survive a failed upload, and go with the message", async ({ browser }) => {
    test.setTimeout(150_000);
    const shots = process.env.E2E_SHOTS_DIR;
    const ctxA = await browser.newContext({ baseURL: stack.webUrl, viewport: { width: 1280, height: 800 } });
    const ctxB = await browser.newContext({ ...devices["Pixel 7"], viewport: { width: 360, height: 740 }, baseURL: stack.webUrl });
    const ctxE = await browser.newContext({ baseURL: stack.webUrl });
    const [a, b, e] = [await ctxA.newPage(), await ctxB.newPage(), await ctxE.newPage()];
    const blocked: string[] = [];
    for (const p of [a, b]) p.on("console", (m) => m.text().includes("Content Security Policy") && blocked.push(m.text()));
    const s = Date.now().toString(36);
    const user = (key: string, name: string) => ({ email: `pv-${key}-${s}@example.test`, username: `pv_${key}_${s}`, displayName: name });
    const [A, B] = [user("a", "Alice Photo"), user("b", "Bob Photo")];
    await signInAndOnboard(stack, a, A);
    await signInAndOnboard(stack, b, B);
    await signInAndOnboard(stack, e, user("e", "Eve Photo"));
    const chat = await createAcceptedConversation(stack, ctxA, ctxB, A.username, B.username);
    await a.goto(`/app/c/${chat}`);
    await b.goto(`/app/c/${chat}`);
    const threadA = a.locator("section.thread:visible");
    const threadB = b.locator("section.thread:visible");

    // The first upload fails; Retry sends it.
    bucket.failUploads = 1;
    const photo = await photoWithPlace(a);
    expect(photo.includes("GPS")).toBe(true);
    await threadA.locator('input[type="file"]').setInputFiles({ name: "IMG_1.jpg", mimeType: "image/jpeg", buffer: photo });
    await expect(threadA.getByText("Couldn’t upload it. Try again.")).toBeVisible();
    await threadA.getByRole("button", { name: "Retry" }).click();

    const opened = threadB.getByRole("button", { name: "Open photo" });
    await expect(opened).toBeEnabled();
    await expect(threadA.getByText("Couldn’t upload it. Try again.")).toHaveCount(0);
    await expect(threadA.getByRole("button", { name: "Open photo" })).toHaveCount(1); // the retry left no second copy
    await expect(threadA.getByText("Not end-to-end encrypted")).toHaveCount(0);
    expect(bucket.objects.size).toBe(1);
    const [id, stored] = [...bucket.objects][0]!;
    expect(stored.includes(Buffer.from([0xff, 0xd8, 0xff]))).toBe(false);
    expect((stored.length - 28) % (16 * 1024)).toBe(0);

    // Bob sees the picture, at the right shape, without the place.
    const got = await opened.locator("img").evaluate(async (img: HTMLImageElement) => {
      await img.decode();
      return { w: img.naturalWidth, h: img.naturalHeight };
    });
    expect(got).toEqual({ w: 1600, h: 1200 });
    expect(await b.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
    await opened.click();
    await expect(b.getByRole("dialog", { name: "Photo" })).toBeVisible();
    if (shots) await b.screenshot({ path: `${shots}/m19e-viewer.png` });
    const [saved] = await Promise.all([b.waitForEvent("download"), b.getByRole("link", { name: "Save" }).click()]);
    const file = readFileSync(await saved.path());
    expect(file.subarray(0, 3)).toEqual(Buffer.from([0xff, 0xd8, 0xff]));
    expect(file.includes("GPS") || file.includes("Exif")).toBe(false);
    await b.getByRole("button", { name: "Close" }).click();
    await expect(b.getByRole("dialog", { name: "Photo" })).toHaveCount(0);

    // Only the two of them get a link.
    expect((await ctxB.request.get(`/files/${id}`)).status()).toBe(200);
    expect((await ctxE.request.get(`/files/${id}`)).status()).toBe(404);

    // Bob records on his phone, changes his mind, then sends one.
    await threadB.getByRole("button", { name: "Record a voice note" }).click();
    await expect(threadB.getByText("Recording")).toBeVisible();
    await threadB.getByRole("button", { name: "Cancel" }).click();
    await expect(threadB.getByRole("textbox")).toBeVisible();
    await threadB.getByRole("button", { name: "Record a voice note" }).click();
    await expect(threadB.locator(".recorder__time")).toHaveText("0:02");
    if (shots) await b.screenshot({ path: `${shots}/m19e-recording.png` });
    await threadB.getByRole("button", { name: "Send voice note" }).click();
    const play = threadA.getByRole("button", { name: "Play voice note" });
    await expect(play).toBeEnabled();
    expect(bucket.objects.size).toBe(2);
    await play.click();
    await expect(threadA.getByRole("button", { name: "Pause voice note" })).toBeVisible();
    await expect.poll(() => threadA.locator("audio").evaluate((el: HTMLAudioElement) => el.currentTime)).toBeGreaterThan(0.3);
    await expect(threadA.getByRole("button", { name: "Play voice note" })).toBeVisible(); // it ended
    await expect(a.locator(".convo-list, nav, aside").getByText(/Voice note, 0:0\d/).first()).toBeVisible();
    if (shots) {
      await a.screenshot({ path: `${shots}/m19e-desktop.png` });
      await b.screenshot({ path: `${shots}/m19e-phone.png` });
    }

    // On a wide screen each side keeps to its own edge.
    await a.setViewportSize({ width: 1738, height: 911 });
    const gaps = await threadA.evaluate((thread) => {
      const box = thread.getBoundingClientRect();
      const theirs = thread.querySelector(".msg-group:not(.msg-group--mine) .msg")!.getBoundingClientRect();
      const mine = thread.querySelector(".msg-group--mine .msg")!.getBoundingClientRect();
      return { left: theirs.left - box.left, right: box.right - mine.right };
    });
    expect(gaps.left).toBeLessThan(40);
    expect(gaps.right).toBeLessThan(40);
    if (shots) await a.screenshot({ path: `${shots}/m19f-wide.png` });
    await a.setViewportSize({ width: 1280, height: 800 });

    // After a reload both come back from the bucket.
    await b.reload();
    await expect(opened).toBeEnabled();
    await expect(threadB.getByRole("button", { name: "Play voice note" })).toBeEnabled();

    // Delivered, but the answer is lost on the way back: Retry finds it and sends nothing twice.
    const stored3 = () => bucket.objects.size === 3;
    let lost = false;
    await a.route("**/app/c/**", async (route) => {
      if (lost || route.request().method() !== "POST" || !stored3()) return route.continue();
      lost = true;
      await route.fetch();
      await route.abort();
    });
    await threadA.locator('input[type="file"]').setInputFiles({ name: "IMG_2.jpg", mimeType: "image/jpeg", buffer: photo });
    await expect(opened).toHaveCount(2);
    await threadA.getByRole("button", { name: "Retry" }).click();
    await expect(threadA.getByRole("button", { name: "Retry" })).toHaveCount(0);
    await expect(threadA.locator(".msg--sending, .msg--failed")).toHaveCount(0);
    await expect(threadA.getByRole("button", { name: "Open photo" })).toHaveCount(2);
    expect(lost).toBe(true);
    expect(bucket.objects.size).toBe(3);
    await a.unroute("**/app/c/**");

    // Deleting the message takes the photo away at once.
    await threadA.locator(".msg", { has: a.locator(".photo") }).first().click({ button: "right" });
    await threadA.getByRole("button", { name: "Delete for everyone" }).click();
    await threadA.getByRole("button", { name: "Delete", exact: true }).click();
    await expect(opened).toHaveCount(1);
    expect((await ctxB.request.get(`/files/${id}`)).status()).toBe(404);

    // A file that has cleared says so.
    bucket.objects.clear();
    await b.reload();
    await expect(threadB.getByText("This voice note is no longer available.", { exact: false })).toBeVisible();
    expect(blocked).toEqual([]);
  });
});
