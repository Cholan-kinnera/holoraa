import { devices, expect, test } from "@playwright/test";
import { createAcceptedConversation, LocalTestStack, signInAndOnboard } from "./helpers/stack";

test.describe("M19a: a long chat", () => {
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

  test("500 messages load page by page without the view jumping", async ({ browser }) => {
    test.setTimeout(120_000);
    const options = { baseURL: stack.webUrl };
    const ctxA = await browser.newContext(options);
    const ctxB = await browser.newContext({ ...devices["Pixel 7"], ...options, viewport: { width: 360, height: 740 } });
    const a = await ctxA.newPage();
    const b = await ctxB.newPage();
    const s = Date.now().toString(36);
    const A = { email: `long-a-${s}@example.test`, username: `long_a_${s}`, displayName: "Ana Long" };
    const B = { email: `long-b-${s}@example.test`, username: `long_b_${s}`, displayName: "Ben Long" };
    await signInAndOnboard(stack, a, A);
    await signInAndOnboard(stack, b, B);
    const conv = await createAcceptedConversation(stack, ctxA, ctxB, A.username, B.username);
    // Runs of three from each side, some long enough to wrap.
    stack.sql(`
      INSERT INTO messages (conversation_id, sender_id, client_message_id, content, sequence_num, created_at)
      SELECT c.id, CASE WHEN (n / 3) % 2 = 0 THEN c.user_a_id ELSE c.user_b_id END, gen_random_uuid(),
        'seeded ' || n || repeat(' and some more words', n % 7), c.last_message_sequence + n, now() - interval '1 minute' * (500 - n)
      FROM conversations c, generate_series(1, 500) n WHERE c.id = '${conv}';
      UPDATE conversations SET last_message_sequence = last_message_sequence + 500 WHERE id = '${conv}';`);

    await b.goto(`/app/c/${conv}`);
    const thread = b.locator("section.thread:visible");
    await expect(thread.getByText(/^(You: )?seeded 500/)).toBeVisible();
    const cdp = await ctxB.newCDPSession(b);
    await cdp.send("Emulation.setCPUThrottlingRate", { rate: 4 });

    // Scrolls up like a thumb would, timing every frame, until all is loaded.
    const run = await thread.locator(".thread__scroll").evaluate(async (el) => {
      const frames: number[] = [];
      let jumps = 0;
      let last = performance.now();
      const until = last + 12_000;
      while (last < until && el.querySelectorAll(".msg").length < 500) {
        const mark = [...el.querySelectorAll(".msg")].find((m) => m.getBoundingClientRect().top > 200);
        const before = mark?.getBoundingClientRect().top ?? 0;
        const at = el.scrollTop;
        el.scrollTop -= 40;
        const moved = at - el.scrollTop;
        const now = await new Promise<number>((done) => requestAnimationFrame(done));
        if (mark?.isConnected && Math.abs(mark.getBoundingClientRect().top - before - moved) > 4) jumps++;
        frames.push(now - last);
        last = now;
      }
      frames.sort((x, y) => x - y);
      return {
        messages: el.querySelectorAll(".msg").length,
        frames: frames.length,
        jumps,
        median: Math.round(frames[Math.floor(frames.length / 2)]!),
        p95: Math.round(frames[Math.floor(frames.length * 0.95)]!),
        worst: Math.round(frames.at(-1)!),
        long: frames.filter((f) => f > 50).length,
      };
    });
    console.log("scroll", JSON.stringify(run));
    expect(run.messages).toBeGreaterThan(200);
    expect(run.jumps).toBe(0);

    await ctxA.close();
    await ctxB.close();
  });
});
