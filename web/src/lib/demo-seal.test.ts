import { describe, expect, it, vi } from "vitest";

import { sealDemo } from "./demo-seal";

describe("sealDemo", () => {
  it("seals with the app's encryption, opens on the other device, and never calls the network", async () => {
    const fetchSpy = vi.spyOn(globalThis, "fetch");
    const result = await sealDemo("See you at nine");
    expect(result.envelope).toMatch(/^e2e1\./);
    expect(result.envelope).not.toContain("nine");
    expect(result.opened).toBe("See you at nine");
    expect(result.sealMs).toBeGreaterThanOrEqual(0);
    expect(fetchSpy).not.toHaveBeenCalled();
  });
});
