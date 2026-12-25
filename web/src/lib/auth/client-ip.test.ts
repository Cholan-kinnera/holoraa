import { describe, expect, it } from "vitest";

import { clientIpHeaders } from "./client-ip";

const env = { HOLORAA_CLIENT_IP_HEADER: "cf-connecting-ip", HOLORAA_CLIENT_IP_SECRET: "s".repeat(32) };

describe("clientIpHeaders", () => {
  it("forwards the address from the configured header with the secret", () => {
    const headers = new Headers({ "cf-connecting-ip": "203.0.113.7" });
    expect(clientIpHeaders(headers, env)).toEqual({
      "X-Holoraa-Client-Ip": "203.0.113.7",
      "X-Holoraa-Client-Ip-Secret": env.HOLORAA_CLIENT_IP_SECRET,
    });
  });

  it("sends nothing when either setting is missing", () => {
    const headers = new Headers({ "cf-connecting-ip": "203.0.113.7" });
    expect(clientIpHeaders(headers, { HOLORAA_CLIENT_IP_HEADER: "cf-connecting-ip" })).toEqual({});
    expect(clientIpHeaders(headers, { HOLORAA_CLIENT_IP_SECRET: "s".repeat(32) })).toEqual({});
  });

  it("ignores other headers and values that are not one address", () => {
    expect(clientIpHeaders(new Headers({ "x-forwarded-for": "203.0.113.7" }), env)).toEqual({});
    expect(clientIpHeaders(new Headers({ "cf-connecting-ip": "203.0.113.7, 10.0.0.1" }), env)).toEqual({});
    expect(clientIpHeaders(new Headers({ "cf-connecting-ip": "not-an-ip" }), env)).toEqual({});
  });
});
