import { devices, expect, test, type Page } from "@playwright/test";
import { createAcceptedConversation, LocalTestStack, signInAndOnboard } from "./helpers/stack";

const CHATS = 40;

/** Accepted chats with notes, straight into the database: 40 sign-ups would hit the code rate limit. */
function seedChats(stack: LocalTestStack, username: string, s: string): void {
  stack.sql(`
    WITH me AS (SELECT id FROM users WHERE username = '${username}'),
    peers AS (
      INSERT INTO users (username, display_name)
      SELECT 'p${s}_' || n, 'Friend ' || n FROM generate_series(1, ${CHATS}) n
      RETURNING id
    ),
    noted AS (INSERT INTO notes (user_id, body) SELECT id, 'out for a long walk by the sea' FROM peers),
    chats AS (
      INSERT INTO conversations (status, user_a_id, user_b_id, initiated_by)
      SELECT 'accepted', LEAST(peers.id, me.id), GREATEST(peers.id, me.id), me.id FROM peers, me
      RETURNING id, user_a_id, user_b_id
    )
    INSERT INTO conversation_members (conversation_id, user_id)
    SELECT id, user_a_id FROM chats UNION ALL SELECT id, user_b_id FROM chats;
  `);
}

async function checkListScrolls(page: Page, shot: string) {
  const shots = process.env.E2E_SHOTS_DIR;
  const rows = page.locator(".conv-row");
  await expect(rows).toHaveCount(CHATS);
  await expect(page.locator(".people-row .note-bubble", { hasText: "long walk" }).first()).toBeVisible();

  // The people row keeps its full height, so no note bubble is cut off.
  const row = (await page.locator(".people-row").boundingBox())!;
  const bubble = (await page.locator(".people-row span.note-bubble").nth(1).boundingBox())!;
  expect(bubble.y).toBeGreaterThanOrEqual(row.y);
  expect(bubble.y + bubble.height).toBeLessThanOrEqual(row.y + row.height);

  // A real wheel over the list reaches the last chat; the title and search stay put.
  const search = page.getByRole("button", { name: "Find people on Holoraa" });
  const before = (await search.boundingBox())!;
  const box = (await page.locator(".shell__sidebar").boundingBox())!;
  await page.mouse.move(box.x + box.width / 2, box.y + box.height - 150);
  await page.mouse.wheel(0, 20_000);
  await expect(rows.last()).toBeInViewport({ ratio: 1 });
  expect((await search.boundingBox())!.y).toBe(before.y);
  await expect(search).toBeInViewport();
  if (shots) await page.screenshot({ path: `${shots}/m16c-${shot}-list-scrolled.png` });
}

test.describe("M16c: fix round", () => {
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

  test("a long chat list scrolls on desktop and phone", async ({ browser }) => {
    test.setTimeout(120_000);
    const s = Date.now().toString(36);
    const me = { email: `scroll-${s}@example.test`, username: `scroll_${s}`, displayName: "Scroll Tester" };
    const desktop = await browser.newContext({ baseURL: stack.webUrl, viewport: { width: 1800, height: 930 } });
    const page = await desktop.newPage();
    await signInAndOnboard(stack, page, me);
    try {
      seedChats(stack, me.username, s);
      await page.reload();
      await checkListScrolls(page, "desktop");

      const phone = await browser.newContext({
        ...devices["Pixel 7"],
        viewport: { width: 360, height: 740 },
        baseURL: stack.webUrl,
        storageState: await desktop.storageState(),
      });
      const small = await phone.newPage();
      await small.goto("/app");
      await checkListScrolls(small, "phone");
      await phone.close();
    } finally {
      stack.sql(`DELETE FROM users WHERE username LIKE 'p${s}\\_%';`);
      await desktop.close();
    }
  });

  test("settings, profile, Holories and focus screens", async ({ browser }) => {
    test.setTimeout(180_000);
    const shots = process.env.E2E_SHOTS_DIR;
    const s = Date.now().toString(36);
    const user = (key: string, name: string) => ({
      email: `look-${key}-${s}@example.test`,
      username: `look_${key}_${s}`,
      displayName: name,
    });
    const A = user("a", "Alice Look");
    const B = user("b", "Bob Look");
    const ctxA = await browser.newContext({ baseURL: stack.webUrl, viewport: { width: 1280, height: 800 } });
    const ctxB = await browser.newContext({ baseURL: stack.webUrl });
    const page = await ctxA.newPage();
    stack.clearOtpRateLimits();
    await signInAndOnboard(stack, page, A);
    await signInAndOnboard(stack, await ctxB.newPage(), B);
    const chat = await createAcceptedConversation(stack, ctxA, ctxB, A.username, B.username);

    const sizes = [
      [1800, 930],
      [1280, 800],
      [360, 740],
    ] as const;
    const screens = ["settings", "settings/account", "settings/password", "settings/privacy", "settings/notifications", "settings/appearance", "profile", "holories?tab=circle", "holories?tab=followers", "holories?tab=following", "notifications"];
    for (const [width, height] of sizes) {
      await page.setViewportSize({ width, height });
      for (const screen of screens) {
        await page.goto(`/app/${screen}`);
        await page.waitForLoadState("networkidle");
        expect(await page.locator(".shell__main").evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true);
        if (shots) await page.screenshot({ path: `${shots}/m16c-${screen.replace(/[/?=]/g, "-")}-${width}.png` });
      }
    }

    await page.setViewportSize({ width: 1280, height: 800 });
    await page.goto(`/app/c/${chat}`);
    // My note and the people beside it sit on one line, at one size.
    const rings = page.locator(".list-scroll .people-row__ring");
    await expect(rings).toHaveCount(2);
    for (const ring of await rings.all()) await expect(ring).toBeVisible();
    const [mine, theirs] = [await rings.nth(0).boundingBox(), await rings.nth(1).boundingBox()];
    expect({ y: mine!.y, height: mine!.height }).toEqual({ y: theirs!.y, height: theirs!.height });
    // Search says what to do, centred and with room around it.
    await page.keyboard.press("Control+k");
    const hint = page.getByRole("dialog").locator(".p-8");
    await expect(hint).toHaveCSS("text-align", "center");
    await expect(hint).toHaveCSS("padding-top", "32px");
    if (shots) await page.screenshot({ path: `${shots}/polish-search.png` });
    await page.keyboard.press("Escape");
    const box = page.locator("section.thread:visible").getByRole("textbox");
    for (const theme of ["midnight", "black", "light"]) {
      await page.evaluate((t) => (document.documentElement.dataset.theme = t), theme);
      await box.focus();
      await page.waitForTimeout(300);
      if (shots) await page.screenshot({ path: `${shots}/m16c-composer-${theme}.png` });
    }
    if (shots) await page.locator(".app-nav").screenshot({ path: `${shots}/m16c-rail-logo.png` });
    await ctxA.close();
    await ctxB.close();
  });
});
