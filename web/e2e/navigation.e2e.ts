import { expect, test } from "@playwright/test";
import { LocalTestStack, signInAndOnboard } from "./helpers/stack";

test.describe("M11: navigation, requests and notifications", () => {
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

  test("a follow and a request show up, and accepting opens the chat on a phone", async ({ browser }) => {
    const shots = process.env.E2E_SHOTS_DIR;
    const desktop = { baseURL: stack.webUrl, viewport: { width: 1280, height: 800 } };
    const ctxA = await browser.newContext(desktop);
    const ctxB = await browser.newContext({ baseURL: stack.webUrl, viewport: { width: 390, height: 780 } });
    const a = await ctxA.newPage();
    const b = await ctxB.newPage();
    const s = Date.now().toString(36);
    const A = { email: `nav-a-${s}@example.test`, username: `nav_a_${s}`, displayName: "Alice Nav" };
    const B = { email: `nav-b-${s}@example.test`, username: `nav_b_${s}`, displayName: "Bob Nav" };
    await signInAndOnboard(stack, a, A);
    await signInAndOnboard(stack, b, B);

    // Alice adds Bob to her orbit and sends a request, through the profile popup.
    await a.getByRole("button", { name: "Find people on Holoraa" }).click();
    await a.getByRole("combobox").or(a.getByRole("searchbox")).or(a.locator('input[type="text"]')).first().fill(B.username);
    await a.getByText(`@${B.username}`).first().click();
    const dialog = a.getByRole("dialog", { name: B.displayName });
    await dialog.getByRole("button", { name: "Add", exact: true }).click();
    await dialog.getByRole("button", { name: /Message/ }).click();
    await a.waitForURL(/\/app\/c\//);
    const thread = a.locator("section.thread:visible");
    await thread.getByRole("textbox").fill("hello bob");
    await thread.getByRole("button", { name: "Send message" }).click();

    // Tapping the name in the chat opens the profile, with the follow state right.
    await thread.getByTitle("View profile").click();
    await expect(a.getByRole("dialog").getByRole("button", { name: "Added", exact: true })).toBeVisible();
    await a.keyboard.press("Escape");

    // On a phone, notifications is the heart above the chat list.
    const nav = b.getByRole("navigation", { name: "Main" });
    await nav.getByRole("link", { name: /Chats/ }).click();
    await b.getByRole("link", { name: /Notifications/ }).click();
    await expect(b.getByText("added you")).toBeVisible();
    await expect(b.getByText("sent you a message request")).toBeVisible();
    if (shots) await b.screenshot({ path: `${shots}/m11-notifications.png` });

    await nav.getByRole("link", { name: /Requests/ }).click();
    await expect(b.getByRole("button", { name: "Accept" })).toBeVisible();
    if (shots) await b.screenshot({ path: `${shots}/m11-requests.png` });
    await b.getByRole("button", { name: "Accept" }).click();
    await b.waitForURL(/\/app\/c\//);
    await expect(nav).toBeHidden();
    const composer = await b.locator("section.thread:visible").getByRole("textbox").boundingBox();
    expect(composer!.y + composer!.height).toBeGreaterThan(780 - 60);
    await expect(b.locator("section.thread:visible .msg").first()).toBeVisible();
    await b.waitForTimeout(1200);
    if (shots) await b.screenshot({ path: `${shots}/m11-thread-phone.png` });
    await b.getByRole("link", { name: "Back to chats" }).click();
    await expect(b.locator("a.conv-row")).toBeVisible();
    await expect(nav).toBeVisible();
    if (shots) await b.screenshot({ path: `${shots}/m11-chats-phone.png` });

    await a.getByRole("navigation", { name: "Main" }).getByRole("link", { name: /Notifications/ }).click();
    await expect(a.getByText("accepted your message request")).toBeVisible();
    if (shots) await a.screenshot({ path: `${shots}/m11-desktop.png` });

    await a.getByRole("navigation", { name: "Main" }).getByRole("link", { name: /Profile/ }).click();
    await expect(a.getByRole("link", { name: /added you/ })).toBeVisible();
    if (shots) await a.screenshot({ path: `${shots}/m12a-profile.png` });
    await b.getByRole("navigation", { name: "Main" }).getByRole("link", { name: /Profile/ }).click();
    await expect(b.getByRole("link", { name: /added you/ })).toBeVisible();
    if (shots) await b.screenshot({ path: `${shots}/m12a-profile-phone.png` });
    await a.getByRole("navigation", { name: "Main" }).getByRole("link", { name: /Chats/ }).click();
    await a.locator("a.conv-row").click();
    await expect(a.locator("section.thread:visible .msg").first()).toBeVisible();
    await a.waitForTimeout(1200);
    if (shots) await a.screenshot({ path: `${shots}/m12a-thread.png` });
    await a.getByRole("navigation", { name: "Main" }).getByRole("link", { name: /Chats/ }).click();
    await a.waitForTimeout(1200);
    if (shots) await a.screenshot({ path: `${shots}/m12a-home.png` });

    const landing = await browser.newPage({ baseURL: stack.webUrl, viewport: { width: 1280, height: 800 } });
    await landing.goto("/");
    await landing.waitForTimeout(1500);
    if (shots) await landing.screenshot({ path: `${shots}/m11-landing.png` });
    // On first sight the phone is in one piece.
    const [frame, box] = await Promise.all([landing.locator(".ph-frame").boundingBox(), landing.locator(".ph-composer").boundingBox()]);
    expect(box!.x).toBeGreaterThanOrEqual(frame!.x);
    expect(box!.y + box!.height).toBeLessThanOrEqual(frame!.y + frame!.height);
    if (shots) {
      for (const y of [500, 1000]) {
        await landing.mouse.wheel(0, 500);
        await landing.waitForTimeout(1500);
        await landing.screenshot({ path: `${shots}/landing-${y}.png` });
      }
    }
    await ctxA.close();
    await ctxB.close();
  });
});
