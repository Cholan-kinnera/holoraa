import fs from "node:fs";

import { expect, test } from "@playwright/test";

import { LocalTestStack, signInAndOnboard } from "./helpers/stack";

test.describe("M23: avatar builder", () => {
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

  test("makes an avatar from parts and uses it as the profile picture", async ({ browser }) => {
    const shots = process.env.E2E_SHOTS_DIR;
    const ctx = await browser.newContext({ baseURL: stack.webUrl, viewport: { width: 1280, height: 900 } });
    const page = await ctx.newPage();
    const s = Date.now().toString(36);
    await signInAndOnboard(stack, page, { email: `av-${s}@example.test`, username: `av_${s}`, displayName: "Avi" });

    await page.goto("/app/settings/account");
    await page.getByRole("button", { name: "Change photo" }).click();
    await page.getByRole("button", { name: "Make your avatar" }).click();
    const builder = page.getByRole("dialog", { name: "Make your avatar" });
    await expect(builder.getByRole("img", { name: "Your avatar" })).toBeVisible();
    if (shots) await page.screenshot({ path: `${shots}/m23a-studio-face.png` });

    await builder.getByRole("button", { name: "Skin 8" }).click();
    await builder.getByRole("tab", { name: "Hair" }).click();
    await builder.getByRole("button", { name: "Curly top" }).click();
    await builder.getByRole("button", { name: "Hair colour 2" }).click();
    if (shots) await page.screenshot({ path: `${shots}/m23a-studio-hair.png` });
    await builder.getByRole("button", { name: "Fashion" }).click();
    await builder.getByRole("tab", { name: "Glasses" }).click();
    await builder.getByRole("button", { name: "Round" }).click();
    await builder.getByRole("tab", { name: "Top" }).click();
    await builder.getByRole("button", { name: "Jacket" }).click();
    await builder.getByRole("tab", { name: "Bottom" }).click();
    await builder.getByRole("button", { name: "Trousers" }).click();
    await builder.getByRole("tab", { name: "Shoes" }).click();
    await builder.getByRole("button", { name: "Boots" }).click();
    if (shots) await page.screenshot({ path: `${shots}/m23a-studio-figure.png` });
    await builder.getByRole("tab", { name: "Background" }).click();
    await builder.getByRole("button", { name: "Background 3" }).click();
    if (shots) await page.screenshot({ path: `${shots}/m23a-studio-bg.png` });

    await builder.getByRole("button", { name: "Use this avatar" }).click();
    await expect(builder).toHaveCount(0);
    const picture = page.locator(".avatar-picker__current img");
    await expect(picture).toHaveAttribute("src", /\/avatars\/u\//);
    if (shots) await page.locator(".avatar-picker").screenshot({ path: `${shots}/m23a-saved.png` });

    // It reopens with the same choices, full screen on a phone.
    await page.setViewportSize({ width: 390, height: 844 });
    await page.getByRole("button", { name: "Make your avatar" }).click();
    if (shots) await page.screenshot({ path: `${shots}/m23a-studio-phone.png` });
    await builder.getByRole("tab", { name: "Hair" }).click();
    await expect(builder.getByRole("button", { name: "Curly top" })).toHaveAttribute("aria-pressed", "true");

    // The same studio makes a Holo being, and undo goes back to the person.
    const kinds = builder.getByRole("group", { name: "Person or Holo being" });
    await kinds.getByRole("button", { name: "Holo being" }).click();
    await expect(builder.getByRole("tab", { name: "Shape" })).toHaveAttribute("aria-selected", "true");
    if (shots) await page.screenshot({ path: `${shots}/m23b-being-phone.png` });
    await builder.getByRole("button", { name: "Undo" }).click();
    await expect(kinds.getByRole("button", { name: "Person" })).toHaveAttribute("aria-pressed", "true");
    await builder.getByRole("button", { name: "Redo" }).click();
    await page.setViewportSize({ width: 1280, height: 900 });

    await builder.getByRole("button", { name: "Cat" }).click();
    await builder.getByRole("button", { name: "Glow 2" }).click();
    if (shots) await page.screenshot({ path: `${shots}/m23b-being-shape.png` });
    await builder.getByRole("tab", { name: "Eyes" }).click();
    await builder.getByRole("button", { name: "Happy" }).click();
    if (shots) await page.screenshot({ path: `${shots}/m23b-being-eyes.png` });
    await builder.getByRole("tab", { name: "Mouth" }).click();
    await builder.getByRole("button", { name: "Kitty" }).click();
    await builder.getByRole("tab", { name: "Ribbon" }).click();
    await builder.getByRole("button", { name: "Comet" }).click();
    if (shots) await page.screenshot({ path: `${shots}/m23b-being-ribbon.png` });
    await builder.getByRole("tab", { name: "Topper" }).click();
    await builder.getByRole("button", { name: "Flower" }).click();
    if (shots) await page.screenshot({ path: `${shots}/m23b-being-topper.png` });
    await builder.getByRole("button", { name: "Surprise me" }).click();
    await builder.getByRole("button", { name: "Undo" }).click();
    await expect(builder.getByRole("button", { name: "Flower" })).toHaveAttribute("aria-pressed", "true");
    await builder.getByRole("tab", { name: "Background" }).click();
    await builder.getByRole("button", { name: "Background 2" }).click();

    const before = await picture.getAttribute("src");
    await builder.getByRole("button", { name: "Use this avatar" }).click();
    await expect(builder).toHaveCount(0);
    await expect(picture).not.toHaveAttribute("src", before!);
    await expect(picture).toHaveAttribute("src", /\/avatars\/u\//);
    await expect.poll(() => picture.evaluate((img: HTMLImageElement) => img.naturalWidth)).toBe(256);
    if (shots) {
      await page.locator(".avatar-picker").screenshot({ path: `${shots}/m23b-saved.png` });
      const jpeg = await page.request.get((await picture.getAttribute("src"))!);
      expect(jpeg.headers()["content-type"]).toBe("image/jpeg");
      fs.writeFileSync(`${shots}/m23b-saved-256.jpg`, await jpeg.body());
    }

    // It reopens as the being, with the person still there to go back to.
    await page.getByRole("button", { name: "Make your avatar" }).click();
    await expect(builder.getByRole("button", { name: "Cat" })).toHaveAttribute("aria-pressed", "true");
    await kinds.getByRole("button", { name: "Person" }).click();
    await builder.getByRole("tab", { name: "Hair" }).click();
    await expect(builder.getByRole("button", { name: "Curly top" })).toHaveAttribute("aria-pressed", "true");
    if (shots) await page.screenshot({ path: `${shots}/m23b-person-again.png` });
    await ctx.close();
  });
});
