import { execFileSync, spawn, type ChildProcess } from "node:child_process";
import fs from "node:fs";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import type { BrowserContext, Page } from "@playwright/test";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(HERE, "..", "..", "..");
const WEB_DIR = path.resolve(HERE, "..", "..");
const API_BIN = path.join(REPO_ROOT, "bin", "api");

function loadRootEnv(): Record<string, string> {
  const result: Record<string, string> = {};
  const envPath = path.join(REPO_ROOT, ".env");
  if (!fs.existsSync(envPath)) return result;

  const content = fs.readFileSync(envPath, "utf8");
  for (const rawLine of content.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith("#")) continue;
    const idx = line.indexOf("=");
    if (idx <= 0) continue;
    const key = line.slice(0, idx).trim();
    const val = line.slice(idx + 1).trim();
    result[key] = val;
  }
  return result;
}

async function allocateFreePort(): Promise<number> {
  return new Promise<number>((resolve, reject) => {
    const srv = net.createServer();
    srv.unref();
    srv.on("error", reject);
    srv.listen(0, "127.0.0.1", () => {
      const addr = srv.address();
      if (!addr || typeof addr === "string") {
        srv.close();
        reject(new Error("failed to allocate TCP port"));
        return;
      }
      const port = addr.port;
      srv.close((err) => (err ? reject(err) : resolve(port)));
    });
  });
}

async function waitForHttpOk(url: string, proc: ChildProcess, label: string, timeoutMs = 20_000): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  let lastErr: unknown;
  while (Date.now() < deadline) {
    if (proc.exitCode !== null || proc.signalCode !== null) {
      throw new Error(`${label} exited prematurely (code=${proc.exitCode}, signal=${proc.signalCode})`);
    }
    try {
      const res = await fetch(url);
      if (res.ok) return;
      lastErr = new Error(`HTTP ${res.status} from ${url}`);
    } catch (err) {
      lastErr = err;
    }
    await new Promise((r) => setTimeout(r, 150));
  }
  throw new Error(`Timed out waiting for ${url}: ${String(lastErr)}`);
}

async function waitForProcessExit(proc: ChildProcess, timeoutMs = 10_000): Promise<void> {
  if (proc.exitCode !== null || proc.signalCode !== null) return;
  await new Promise<void>((resolve, reject) => {
    const timer = setTimeout(() => {
      proc.kill("SIGKILL");
      reject(new Error("Timed out waiting for process exit"));
    }, timeoutMs);
    proc.once("exit", () => {
      clearTimeout(timer);
      resolve();
    });
  });
}

export class LocalTestStack {
  readonly mailOutboxDir: string;
  readonly apiPort: number;
  readonly webPort: number;
  readonly apiUrl: string;
  readonly apiLocalhostUrl: string;
  readonly webUrl: string;
  private readonly envVars: NodeJS.ProcessEnv;
  private apiProc: ChildProcess | null = null;
  private webProc: ChildProcess | null = null;
  private webEnv: Record<string, string> = {};

  private constructor(apiPort: number, webPort: number, apiEnv: Record<string, string> = {}) {
    if (!fs.existsSync(API_BIN)) {
      throw new Error(`Missing ${API_BIN}. Run "make build" before running E2E tests.`);
    }
    this.apiPort = apiPort;
    this.webPort = webPort;
    this.apiUrl = `http://127.0.0.1:${apiPort}`;
    this.apiLocalhostUrl = `http://localhost:${apiPort}`;
    this.webUrl = `http://localhost:${webPort}`;

    this.mailOutboxDir = fs.mkdtempSync(path.join(os.tmpdir(), "holoraa-e2e-mail-"));
    const rootEnv = loadRootEnv();
    const dbUrl = process.env.HOLORAA_DATABASE_URL || rootEnv.HOLORAA_DATABASE_URL;
    const authSecret = process.env.HOLORAA_AUTH_SECRET || rootEnv.HOLORAA_AUTH_SECRET;
    if (!dbUrl || !authSecret) {
      throw new Error("HOLORAA_DATABASE_URL and HOLORAA_AUTH_SECRET must be set via env or .env.");
    }

    this.envVars = {
      ...process.env,
      HOLORAA_DATABASE_URL: dbUrl,
      HOLORAA_AUTH_SECRET: authSecret,
      HOLORAA_ENV: "development",
      HOLORAA_COOKIE_SECURE: "false",
      HOLORAA_LOG_LEVEL: "warn",
      HOLORAA_MAIL_PROVIDER: "fake",
      HOLORAA_MAIL_OUTBOX_DIR: this.mailOutboxDir,
      HOLORAA_HTTP_ADDR: `127.0.0.1:${apiPort}`,
      HOLORAA_API_URL: this.apiUrl,
      HOLORAA_ALLOWED_ORIGINS: this.webUrl,
      HOSTNAME: "127.0.0.1",
      PORT: String(webPort),
      NODE_ENV: "production",
      ...apiEnv,
    };
  }

  /** apiEnv adds or overrides environment variables for the API and web processes (e.g. a lower connection cap). */
  static async create(apiEnv: Record<string, string> = {}): Promise<LocalTestStack> {
    const apiPort = process.env.E2E_API_PORT ? Number(process.env.E2E_API_PORT) : await allocateFreePort();
    const webPort = process.env.E2E_WEB_PORT ? Number(process.env.E2E_WEB_PORT) : await allocateFreePort();
    return new LocalTestStack(apiPort, webPort, apiEnv);
  }

  /** Extra environment for the web process only (e.g. pointing it at a fault-injecting API proxy). */
  setWebEnv(env: Record<string, string>): void {
    this.webEnv = env;
  }

  /** Changes the API's environment; it takes effect at the next startApi. */
  setApiEnv(env: Record<string, string>): void {
    Object.assign(this.envVars, env);
  }

  migrateUp(): void {
    execFileSync(API_BIN, ["migrate", "up"], {
      cwd: REPO_ROOT,
      env: this.envVars,
      stdio: "pipe",
    });
  }

  async startApi(): Promise<void> {
    if (this.apiProc && this.apiProc.exitCode === null) return;
    const proc = spawn(API_BIN, ["serve"], {
      cwd: REPO_ROOT,
      env: this.envVars,
      stdio: "pipe",
    });
    this.apiProc = proc;
    proc.stderr?.on("data", (chunk: Buffer) => {
      const text = chunk.toString("utf8").trim();
      if (text) console.error(`[api stderr] ${text}`);
    });
    await waitForHttpOk(`${this.apiUrl}/v1/health`, proc, "api");
  }

  async stopApi(): Promise<void> {
    if (!this.apiProc) return;
    const proc = this.apiProc;
    this.apiProc = null;
    if (proc.exitCode === null) {
      proc.kill("SIGTERM");
      await waitForProcessExit(proc);
    }
  }

  async startWeb(): Promise<void> {
    if (this.webProc && this.webProc.exitCode === null) return;
    if (!fs.existsSync(path.join(WEB_DIR, ".next", "BUILD_ID"))) {
      throw new Error(`Missing production Next.js build in ${WEB_DIR}/.next. Run "npm run build" in web/ first.`);
    }
    const proc = spawn(process.execPath, ["server.mjs"], {
      cwd: WEB_DIR,
      env: { ...this.envVars, ...this.webEnv },
      stdio: "pipe",
    });
    this.webProc = proc;
    proc.stderr?.on("data", (chunk: Buffer) => {
      const text = chunk.toString("utf8").trim();
      if (text) console.error(`[web stderr] ${text}`);
    });
    await waitForHttpOk(`${this.webUrl}/status`, proc, "web");
  }

  async stopAll(): Promise<void> {
    if (this.webProc) {
      const proc = this.webProc;
      this.webProc = null;
      if (proc.exitCode === null) {
        proc.kill("SIGTERM");
        await waitForProcessExit(proc).catch(() => {});
      }
    }
    await this.stopApi().catch(() => {});
    fs.rmSync(this.mailOutboxDir, { recursive: true, force: true });
  }

  /** Shifts recent OTP send timestamps back 2h so local/E2E runs avoid 60s email & 20/h loopback rate limits. */
  clearOtpRateLimits(): void {
    const dbUrl = this.envVars.HOLORAA_DATABASE_URL!;
    this.sql(
      "UPDATE auth_events SET created_at = created_at - interval '2 hours' WHERE kind = 'otp_sent' AND created_at > now() - interval '2 hours';",
    );
  }

  /** Runs SQL on the test database, to seed what would be too slow to make through the app. */
  sql(sql: string): void {
    const dbUrl = this.envVars.HOLORAA_DATABASE_URL!;

    // Direct psql connects to any target URL (CI PostgreSQL service containers or local PG).
    try {
      execFileSync("psql", [dbUrl, "-v", "ON_ERROR_STOP=1", "-c", sql], { stdio: "pipe" });
      return;
    } catch {
      // Fall through to container-based psql when psql is not installed on the host.
    }

    const parsed = new URL(dbUrl);
    const dbUser = decodeURIComponent(parsed.username || "holoraa");
    const dbName = parsed.pathname.replace(/^\//, "") || "holoraa_dev";

    try {
      execFileSync(
        "docker",
        [
          "compose",
          "--env-file",
          path.join(REPO_ROOT, ".env"),
          "-f",
          path.join(REPO_ROOT, "infra", "compose", "docker-compose.yml"),
          "exec",
          "-T",
          "postgres",
          "psql",
          "-U",
          dbUser,
          "-d",
          dbName,
          "-v",
          "ON_ERROR_STOP=1",
          "-c",
          sql,
        ],
        { cwd: REPO_ROOT, stdio: "pipe" },
      );
      return;
    } catch {
      // Fall through if compose is unavailable or an explicit container override is used.
    }

    const container = process.env.E2E_POSTGRES_CONTAINER || "holoraa-v2-postgres";
    execFileSync(
      "docker",
      ["exec", container, "psql", "-U", dbUser, "-d", dbName, "-v", "ON_ERROR_STOP=1", "-c", sql],
      { stdio: "pipe" },
    );
  }

  async readLatestOtpFor(email: string, sinceMs: number, timeoutMs = 10_000): Promise<string> {
    const normalized = email.trim().toLowerCase();
    const deadline = Date.now() + timeoutMs;
    while (Date.now() < deadline) {
      const files = fs.readdirSync(this.mailOutboxDir).filter((f) => f.endsWith(".txt")).sort().reverse();
      for (const file of files) {
        const fullPath = path.join(this.mailOutboxDir, file);
        const stat = fs.statSync(fullPath);
        if (stat.mtimeMs < sinceMs - 1000) continue;
        const body = fs.readFileSync(fullPath, "utf8");
        if (!body.toLowerCase().includes(`to: ${normalized}`)) continue;
        const match = body.match(/sign-in code is (\d{6})/i);
        if (match?.[1]) {
          return match[1];
        }
      }
      await new Promise((r) => setTimeout(r, 100));
    }
    throw new Error(`Timed out waiting for OTP email in outbox for ${normalized}`);
  }
}

export const E2E_PASSWORD = "correct horse battery";

/** Signs in an account made by signInAndOnboard, as on a second device. */
export async function signInExisting(page: Page, email: string): Promise<void> {
  await page.goto("/sign-in");
  await page.locator('input[name="identifier"]').fill(email);
  await page.locator('input[name="password"]').fill(E2E_PASSWORD);
  await page.getByRole("button", { name: "Sign in", exact: true }).click();

  await page.waitForURL(/\/app$/);
}

export async function signInAndOnboard(
  stack: LocalTestStack,
  page: Page,
  user: { email: string; username: string; displayName: string },
): Promise<void> {
  const startedAt = Date.now();
  await page.goto("/sign-in");
  await page.getByRole("link", { name: "Create account" }).click();
  await page.locator('input[name="email"]').fill(user.email);
  await page.getByRole("button", { name: "Send code" }).click();

  await page.locator('input[name="code"]').waitFor({ state: "visible" });
  const otp = await stack.readLatestOtpFor(user.email, startedAt);
  await page.locator('input[name="code"]').fill(otp);
  await page.getByRole("button", { name: "Continue" }).click();

  await page.waitForURL(/\/app\/profile\?setup=1/);
  await page.locator('input[name="username"]').fill(user.username);
  await page.locator('input[name="displayName"]').fill(user.displayName);
  await page.locator('input[name="password"]').fill(E2E_PASSWORD);
  await page.getByRole("button", { name: "Complete profile" }).click();

  await page.waitForURL(/\/app$/);
}

export async function createAcceptedConversation(
  stack: LocalTestStack,
  ctxA: BrowserContext,
  ctxB: BrowserContext,
  usernameA: string,
  usernameB: string,
): Promise<string> {
  // Use localhost (not 127.0.0.1) so Playwright's host-only cookie jar sends the session cookie.
  const apiLocalhost = stack.apiLocalhostUrl;
  const sessionA = await ctxA.request.get(`${apiLocalhost}/v1/auth/session`);
  if (!sessionA.ok()) throw new Error(`A session check failed: ${sessionA.status()}`);
  const sessionAData = (await sessionA.json()) as { csrfToken: string };
  const sessionB = await ctxB.request.get(`${apiLocalhost}/v1/auth/session`);
  if (!sessionB.ok()) throw new Error(`B session check failed: ${sessionB.status()}`);
  const sessionBData = (await sessionB.json()) as { csrfToken: string };

  const headersA = { Origin: stack.webUrl, "X-CSRF-Token": sessionAData.csrfToken };
  const headersB = { Origin: stack.webUrl, "X-CSRF-Token": sessionBData.csrfToken };

  // Mutual follow so the direct conversation starts in "accepted" status.
  const followAB = await ctxA.request.post(`${apiLocalhost}/v1/users/${usernameB}/follow`, { headers: headersA });
  if (!followAB.ok()) throw new Error(`A follow B failed: ${followAB.status()}`);
  const followBA = await ctxB.request.post(`${apiLocalhost}/v1/users/${usernameA}/follow`, { headers: headersB });
  if (!followBA.ok()) throw new Error(`B follow A failed: ${followBA.status()}`);

  const convRes = await ctxA.request.post(`${apiLocalhost}/v1/conversations/direct`, {
    headers: headersA,
    data: { targetUsername: usernameB },
  });
  if (!convRes.ok()) throw new Error(`Create conversation failed: ${convRes.status()}`);
  const convData = (await convRes.json()) as { id: string };
  return convData.id;
}
