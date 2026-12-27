import http from "node:http";
import type { AddressInfo } from "node:net";

/** Stands in for R2: browser rules (CORS) included, signatures not (a Go test checks those). */
export class FakeBucket {
  readonly objects = new Map<string, Buffer>();
  /** Refuse this many uploads. */
  failUploads = 0;
  private server: http.Server;

  private constructor(private origin: () => string) {
    this.server = http.createServer((req, res) => {
      const url = new URL(req.url!, "http://x");
      const key = url.pathname.split("/").at(-1)!;
      if (req.headers.origin === this.origin()) {
        res.setHeader("Access-Control-Allow-Origin", req.headers.origin);
        res.setHeader("Access-Control-Allow-Methods", "GET, PUT");
      }
      const parts: Buffer[] = [];
      req.on("data", (c: Buffer) => parts.push(c));
      req.on("end", () => {
        const end = (status: number, body?: Buffer) => res.writeHead(status).end(body);
        if (req.method === "OPTIONS") return end(204);
        if (!url.searchParams.get("X-Amz-Signature")) return end(403);
        if (req.method === "PUT") {
          if (this.failUploads > 0) {
            this.failUploads--;
            return end(500);
          }
          this.objects.set(key, Buffer.concat(parts));
          return end(200);
        }
        if (req.method === "DELETE") {
          this.objects.delete(key);
          return end(204);
        }
        const found = this.objects.get(key);
        if (!found) return end(404);
        res.setHeader("Content-Length", found.length);
        return end(200, req.method === "HEAD" ? undefined : found);
      });
    });
  }

  static async start(origin: () => string): Promise<FakeBucket> {
    const b = new FakeBucket(origin);
    await new Promise<void>((resolve) => b.server.listen(0, "127.0.0.1", resolve));
    return b;
  }

  get env(): Record<string, string> {
    return {
      HOLORAA_R2_ENDPOINT: `http://127.0.0.1:${(this.server.address() as AddressInfo).port}`,
      HOLORAA_R2_BUCKET: "holoraa-files",
      HOLORAA_R2_ACCESS_KEY_ID: "test",
      HOLORAA_R2_SECRET_ACCESS_KEY: "test",
    };
  }

  stop(): void {
    this.server.closeAllConnections();
    this.server.close();
  }
}
