import { devices, expect, test, type Page } from "@playwright/test";
import { createAcceptedConversation, LocalTestStack, signInAndOnboard } from "./helpers/stack";

test.describe("M15e: Holories", () => {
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

  test("counts, tabs, orbit, remove follower and the chat header card", async ({ browser }) => {
    test.setTimeout(120_000);
    const shots = process.env.E2E_SHOTS_DIR;
    const ctxA = await browser.newContext({ baseURL: stack.webUrl, viewport: { width: 1280, height: 800 } });
    const ctxB = await browser.newContext({ ...devices["Pixel 7"], viewport: { width: 360, height: 780 }, baseURL: stack.webUrl });
    const a = await ctxA.newPage();
    const b = await ctxB.newPage();
    const s = Date.now().toString(36);
    const user = (key: string, name: string) => ({
      email: `hol-${key}-${s}@example.test`,
      username: `hol_${key}_${s}`,
      displayName: name,
    });
    const A = user("a", "Alice Hol");
    const B = user("b", "Bob Hol");
    await signInAndOnboard(stack, a, A);
    await signInAndOnboard(stack, b, B);
    const chat = await createAcceptedConversation(stack, ctxA, ctxB, A.username, B.username);

    const tour = async (page: Page, other: string, size: "phone" | "desktop") => {
      await page.goto("/app/profile");
      await page.getByRole("button", { name: "Add a note" }).click();
      await page.getByRole("textbox", { name: "Note" }).fill(`hi from ${size}`);
      await page.getByRole("button", { name: "Share", exact: true }).click();
      await expect(page.getByRole("button", { name: `Your note: hi from ${size}. Change it` })).toBeVisible();
      await expect(page.getByRole("region", { name: "Your Circle" })).toContainText(other);
      await expect(page.getByRole("link", { name: `You and ${other}` })).toHaveAttribute("href", `/app/c/${chat}/holorie`);
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
      if (shots) await page.screenshot({ path: `${shots}/m19d-${size}-profile.png` });
      await page.getByRole("link", { name: "1 added you" }).click();
      await expect(page).toHaveURL(/\/app\/holories\?tab=followers$/);
      await expect(page.getByRole("heading", { name: "Holories" })).toBeVisible();
      const row = page.locator(".people-page li.person", { hasText: other });
      for (const tab of ["Circle 1", "Added you 1", "You added 1"]) {
        await page.getByRole("button", { name: tab, exact: true }).click();
        await expect(row).toBeVisible();
      }
      await page.getByRole("searchbox").fill("nobody");
      await expect(page.getByText("No one here matches")).toBeVisible();
      await page.getByRole("searchbox").fill("");
      const circle = page.getByRole("button", { name: "Circle 1", exact: true });
      await circle.click();
      await expect(circle).toHaveAttribute("aria-pressed", "true");
      if (shots) await page.screenshot({ path: `${shots}/m15e-${size}-list.png` });
      await page.getByRole("button", { name: "Orbit", exact: true }).click();
      const orbiting = page.locator(".orbit").getByRole("button", { name: new RegExp(`^${other}`) });
      await expect(orbiting).toBeVisible();
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
      if (shots) await page.screenshot({ path: `${shots}/m15e-${size}-orbit.png` });
      // It floats, so it never counts as stable.
      await orbiting.click({ force: true });
      await expect(page.getByRole("dialog")).toContainText(other);
      await expect(page.getByRole("dialog").getByRole("link", { name: "Moments you keep together" })).toBeVisible();
      if (size === "phone") await expect(page.getByRole("dialog")).toContainText("hi from desktop");
      if (shots) await page.screenshot({ path: `${shots}/m19d-${size}-card.png` });
      await page.keyboard.press("Escape");
      await page.getByRole("button", { name: "List", exact: true }).click();
    };
    await tour(a, B.displayName, "desktop");
    await tour(b, A.displayName, "phone");

    // Remove someone who added you, with a confirm step; the other "remove" is not beside it.
    await a.getByRole("button", { name: "Added you 1", exact: true }).click();
    await expect(a.getByRole("button", { name: "Remove", exact: true })).toHaveCount(1);
    await a.getByRole("button", { name: "Remove", exact: true }).click();
    await expect(a.getByRole("alertdialog")).toContainText("They will no longer have you added.");
    await a.getByRole("button", { name: "Cancel" }).click();
    await a.getByRole("button", { name: "Remove", exact: true }).click();
    await a.getByRole("button", { name: "Remove", exact: true }).click();
    await expect(a.getByText("No one has added you yet.")).toBeVisible();
    await a.getByRole("button", { name: "You added 1", exact: true }).click();
    await expect(a.getByRole("button", { name: "Remove", exact: true })).toBeVisible();
    await expect(a.locator(".people-page li.person", { hasText: B.displayName })).toBeVisible();

    // The other person's name in a chat opens their card.
    await a.goto(`/app/c/${chat}`);
    await a.locator("section.thread:visible").getByRole("button", { name: /view profile/ }).click();
    await expect(a.getByRole("dialog")).toContainText(B.displayName);

    await ctxA.close();
    await ctxB.close();
  });
});
