import { beforeEach, describe, expect, it, vi } from "vitest";

import { getConversationDevicesAction } from "@/app/app/messages/actions";
import { toB64u } from "@/lib/e2e/bytes";
import { trustsPeerKey } from "@/lib/e2e/client";
import { generateDevice, type PublicDevice } from "@/lib/e2e/envelope";
import { bindPeer, getPin } from "@/lib/e2e/keystore";

import { openDescription, sealDescription } from "./signature";

vi.mock("@/app/app/messages/actions", () => ({ getConversationDevicesAction: vi.fn() }));
vi.mock("@/lib/e2e/keystore", () => ({ bindPeer: vi.fn(), getPin: vi.fn() }));

const SDP = "v=0\r\na=fingerprint:sha-256 BB:BB\r\nm=audio 9\r\na=fingerprint:sha-256 AA:AA\r\n";
const yes = async () => true;

describe("signed call descriptions", () => {
  it("returns the SDP signed by a trusted key", async () => {
    const me = await generateDevice();
    const data = await sealDescription(me, "call-1", "offer", SDP);
    const trusts = vi.fn(yes);
    await expect(openDescription(data, "call-1", "offer", trusts)).resolves.toBe(SDP);
    expect(trusts).toHaveBeenCalledWith(toB64u(me.identityPub));
  });

  it("rejects a swapped fingerprint, another call, another role and an untrusted key", async () => {
    const me = await generateDevice();
    const data = await sealDescription(me, "call-1", "offer", SDP);
    await expect(openDescription(data.replace("AA:AA", "CC:CC"), "call-1", "offer", yes)).rejects.toThrow();
    await expect(openDescription(data, "call-2", "offer", yes)).rejects.toThrow();
    await expect(openDescription(data, "call-1", "answer", yes)).rejects.toThrow();
    await expect(openDescription(data, "call-1", "offer", async () => false)).rejects.toThrow();
  });

  it("rejects no fingerprint, junk and an added fingerprint", async () => {
    const me = await generateDevice();
    await expect(sealDescription(me, "c", "offer", "v=0\r\n")).rejects.toThrow("fingerprint");
    const data = JSON.parse(await sealDescription(me, "c", "offer", SDP)) as { sdp: string };
    const moved = "v=0\r\na=fingerprint:sha-256 AA:AA\r\nm=audio 9\r\na=fingerprint:sha-256 BB:BB\r\n";
    for (const sdp of ["v=0\r\n", `${SDP}a=fingerprint:sha-256 EE:EE\r\n`, `${SDP}a=FINGERPRINT:sha-256 EE:EE\r\n`, moved]) {
      await expect(openDescription(JSON.stringify({ ...data, sdp }), "c", "offer", yes)).rejects.toThrow();
    }
    for (const junk of ["", "null", "{}", '{"sdp":1}']) {
      await expect(openDescription(junk, "c", "offer", yes)).rejects.toThrow();
    }
  });
});

describe("trustsPeerKey (the rules messages use)", () => {
  let key: string;
  let listed: PublicDevice;
  beforeEach(async () => {
    const d = await generateDevice();
    key = toB64u(d.identityPub);
    listed = {
      id: "d1",
      userId: "peer",
      identityKey: key,
      encKey: toB64u(d.encKeys[0]!.pub),
      encKeyId: 1,
      encKeySig: toB64u(d.encKeys[0]!.sig),
    };
    vi.mocked(getConversationDevicesAction).mockResolvedValue({ ok: true, devices: [listed] });
    vi.mocked(bindPeer).mockResolvedValue(true);
    vi.mocked(getPin).mockResolvedValue(null);
  });

  it("trusts the server's list on first use only", async () => {
    await expect(trustsPeerKey("me", "conv", "peer", key)).resolves.toBe(true);
    await expect(trustsPeerKey("me", "conv", "someone-else", key)).resolves.toBe(false);
    vi.mocked(getPin).mockResolvedValue([toB64u(new Uint8Array(32))]);
    await expect(trustsPeerKey("me", "conv", "peer", key)).resolves.toBe(false);
    vi.mocked(getPin).mockResolvedValue([key]);
    await expect(trustsPeerKey("me", "conv", "peer", key)).resolves.toBe(true);
  });

  it("refuses when the chat's peer changed", async () => {
    vi.mocked(bindPeer).mockResolvedValue(false);
    await expect(trustsPeerKey("me", "conv", "peer", key)).resolves.toBe(false);
  });
});
