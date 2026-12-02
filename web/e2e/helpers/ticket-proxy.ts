import http from "node:http";
import net, { type AddressInfo } from "node:net";

export interface TicketRequestRecord {
  /** Epoch milliseconds when the proxy received the request. */
  at: number;
  /** True when the request carried the session cookie the fault rule targets. */
  targeted: boolean;
  /** True when the proxy answered it with 429 instead of forwarding it. */
  limited: boolean;
}

/**
 * Test-only HTTP proxy between the web server and the API. It forwards everything unchanged, except
 * that ticket requests from one chosen session can be answered with a deterministic 429 and
 * Retry-After. The web server calls the API server-to-server, so a browser cannot intercept it, and
 * the real limiter (10 per minute) would make a test wait up to a minute. WebSocket upgrades are
 * piped through untouched, because the browser's CSP only allows same-origin sockets, which the
 * web server proxies to this address.
 */
export class TicketFaultProxy {
  readonly ticketRequests: TicketRequestRecord[] = [];
  private server: http.Server | null = null;
  private rule: { cookie: string; remaining: number; retryAfterSeconds: number } | null = null;

  constructor(private readonly target: string) {}

  get url(): string {
    if (!this.server) throw new Error("proxy not started");
    return `http://127.0.0.1:${(this.server.address() as AddressInfo).port}`;
  }

  async start(): Promise<void> {
    const target = new URL(this.target);
    this.server = http.createServer((req, res) => {
      if (req.method === "POST" && req.url?.split("?")[0] === "/v1/realtime/ticket") {
        const targeted = !!this.rule && (req.headers.cookie ?? "").includes(this.rule.cookie);
        const limited = targeted && this.rule!.remaining > 0;
        this.ticketRequests.push({ at: Date.now(), targeted, limited });
        if (limited) {
          const { retryAfterSeconds } = this.rule!;
          this.rule!.remaining--;
          req.resume();
          const body = JSON.stringify({ type: "about:blank", title: "Too Many Requests", status: 429, detail: "Too many ticket requests. Try again later." });
          res.writeHead(429, { "Content-Type": "application/problem+json", "Retry-After": String(retryAfterSeconds), "Content-Length": Buffer.byteLength(body) });
          res.end(body);
          return;
        }
      }
      const upstream = http.request(
        { host: target.hostname, port: target.port, method: req.method, path: req.url, headers: req.headers },
        (up) => {
          res.writeHead(up.statusCode ?? 502, up.headers);
          up.pipe(res);
        },
      );
      upstream.on("error", () => {
        if (!res.headersSent) res.writeHead(502);
        res.end();
      });
      req.pipe(upstream);
    });
    this.server.on("upgrade", (req, socket, head) => {
      const up = net.connect(Number(target.port), target.hostname, () => {
        const lines = [`${req.method} ${req.url} HTTP/1.1`];
        for (let i = 0; i < req.rawHeaders.length; i += 2) {
          const name = req.rawHeaders[i]!;
          lines.push(`${name}: ${name.toLowerCase() === "host" ? target.host : req.rawHeaders[i + 1]}`);
        }
        up.write(lines.join("\r\n") + "\r\n\r\n");
        if (head.length > 0) up.write(head);
        socket.pipe(up);
        up.pipe(socket);
      });
      up.on("error", () => socket.destroy());
      socket.on("error", () => up.destroy());
    });
    await new Promise<void>((resolve) => this.server!.listen(0, "127.0.0.1", resolve));
  }

  /** Answers the next `count` ticket requests that carry `cookieValue` with 429 and Retry-After. */
  limitNext(cookieValue: string, count: number, retryAfterSeconds: number): void {
    this.rule = { cookie: cookieValue, remaining: count, retryAfterSeconds };
  }

  async stop(): Promise<void> {
    const s = this.server;
    this.server = null;
    if (s) await new Promise<void>((resolve) => s.close(() => resolve()));
  }
}
