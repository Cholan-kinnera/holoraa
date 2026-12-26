import { describe, expect, it } from "vitest";

import { HSTS_VALUE, securityHeaders } from "./security-headers";

const names = (production: boolean) => securityHeaders(production).map((h) => h.key);

describe("securityHeaders", () => {
  it("sets HSTS in production, one year, without includeSubDomains or preload", () => {
    const hsts = securityHeaders(true).find((h) => h.key === "Strict-Transport-Security");

    expect(hsts?.value).toBe(HSTS_VALUE);
    expect(HSTS_VALUE).toBe("max-age=31536000");
    expect(HSTS_VALUE).not.toMatch(/includeSubDomains|preload/i);
  });

  it("does not set HSTS outside production", () => {
    expect(names(false)).not.toContain("Strict-Transport-Security");
  });

  it("always sets the other defensive headers", () => {
    for (const production of [true, false]) {
      expect(names(production)).toEqual(
        expect.arrayContaining([
          "X-Content-Type-Options",
          "Referrer-Policy",
          "X-Frame-Options",
          "Permissions-Policy",
          "Cross-Origin-Opener-Policy",
          "Cross-Origin-Resource-Policy",
        ]),
      );
    }
  });

  it("denies device and tracking features (bar what our own calls use), and isolates the origin", () => {
    const byName = Object.fromEntries(securityHeaders(true).map((h) => [h.key, h.value]));
    for (const feature of ["camera=(self)", "microphone=(self)", "display-capture=(self)", "geolocation=()", "browsing-topics=()"]) {
      expect(byName["Permissions-Policy"]).toContain(feature);
    }
    expect(byName["Cross-Origin-Opener-Policy"]).toBe("same-origin");
    expect(byName["Cross-Origin-Resource-Policy"]).toBe("same-origin");
  });
});
