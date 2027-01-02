import { describe, expect, it, vi } from "vitest";

import { readApiBaseUrl, wakeApi } from "./client";

describe("readApiBaseUrl", () => {
  it("returns null when HOLORAA_API_URL is missing or blank", () => {
    expect(readApiBaseUrl({})).toBeNull();
    expect(readApiBaseUrl({ HOLORAA_API_URL: "" })).toBeNull();
    expect(readApiBaseUrl({ HOLORAA_API_URL: "   " })).toBeNull();
  });

  it("returns null for a value that is not a URL", () => {
    expect(readApiBaseUrl({ HOLORAA_API_URL: "not a url" })).toBeNull();
  });

  it("returns null for a URL scheme other than http or https", () => {
    expect(readApiBaseUrl({ HOLORAA_API_URL: "ftp://127.0.0.1:8080" })).toBeNull();
    expect(readApiBaseUrl({ HOLORAA_API_URL: "javascript:alert(1)" })).toBeNull();
  });

  it("keeps only the origin, so a path or query cannot change the request base", () => {
    expect(readApiBaseUrl({ HOLORAA_API_URL: "http://127.0.0.1:8080/some/path?x=1" })).toBe("http://127.0.0.1:8080");
  });

  it("trims whitespace and accepts https", () => {
    expect(readApiBaseUrl({ HOLORAA_API_URL: "  https://api.example.test  " })).toBe("https://api.example.test");
  });
});

describe("wakeApi", () => {
  it("pings /v1/ready without waiting, and does nothing when unconfigured", async () => {
    const fetchMock = vi.fn().mockRejectedValue(new Error("asleep"));
    vi.stubGlobal("fetch", fetchMock);
    wakeApi(null);
    expect(fetchMock).not.toHaveBeenCalled();
    wakeApi("https://api.example.test");
    expect(fetchMock.mock.calls[0]?.[0]).toBe("https://api.example.test/v1/ready");
    await Promise.resolve(); // a rejected ping must not throw
    vi.unstubAllGlobals();
  });
});
