import { beforeEach, describe, expect, it, vi } from "vitest";

import { getConversationDevicesAction } from "@/app/app/messages/actions";
import { toB64u } from "@/lib/e2e/bytes";
import { trustsPeerKey } from "@/lib/e2e/client";
import { generateDevice, type PublicDevice } from "@/lib/e2e/envelope";
import { bindPeer, getPin, pinOnce } from "@/lib/e2e/keystore";

import { openDescription, sealDescription, type CallContext } from "./signature";

vi.mock("@/app/app/messages/actions", () => ({ getConversationDevicesAction: vi.fn() }));
vi.mock("@/lib/e2e/keystore", () => ({ bindPeer: vi.fn(), getPin: vi.fn(), pinOnce: vi.fn() }));

const SDP = "v=0\r\na=fingerprint:sha-256 BB:BB\r\nm=audio 9\r\na=fingerprint:sha-256 AA:AA\r\n";
const yes = async () => true;
const ctx = (over: Partial<CallContext> = {}): CallContext => ({ conversationId: "conv", callId: "call-1", from: "ana", to: "bo", ...over });

describe("signed call descriptions", () => {
  it("returns the SDP signed by a trusted key", async () => {
    const me = await generateDevice();
    const data = await sealDescription(me, ctx(), "offer", SDP);
    const trusts = vi.fn(yes);
    await expect(openDescription(data, ctx(), "offer", trusts)).resolves.toBe(SDP);
    expect(trusts).toHaveBeenCalledWith(toB64u(me.identityPub));
  });

  it("rejects a swapped fingerprint, another call, another role and an untrusted key", async () => {
    const me = await generateDevice();
    const data = await sealDescription(me, ctx(), "offer", SDP);
    await expect(openDescription(data.replace("AA:AA", "CC:CC"), ctx(), "offer", yes)).rejects.toThrow();
    await expect(openDescription(data, ctx({ callId: "call-2" }), "offer", yes)).rejects.toThrow();
    await expect(openDescription(data, ctx(), "answer", yes)).rejects.toThrow();
    await expect(openDescription(data, ctx(), "offer", async () => false)).rejects.toThrow();
  });

  it("rejects another chat, other people and another offer", async () => {
    const me = await generateDevice();
    const data = await sealDescription(me, ctx({ offer: "o1" }), "answer", SDP);
    await expect(openDescription(data, ctx({ offer: "o1" }), "answer", yes)).resolves.toBe(SDP);
    for (const other of [{ conversationId: "x" }, { from: "x" }, { to: "x" }, { offer: "o2" }]) {
      await expect(openDescription(data, ctx({ offer: "o1", ...other }), "answer", yes)).rejects.toThrow();
    }
  });

  it("rejects no fingerprint, junk and an added fingerprint", async () => {
    const me = await generateDevice();
    await expect(sealDescription(me, ctx(), "offer", "v=0\r\n")).rejects.toThrow("fingerprint");
    const data = JSON.parse(await sealDescription(me, ctx(), "offer", SDP)) as { sdp: string };
    const moved = "v=0\r\na=fingerprint:sha-256 AA:AA\r\nm=audio 9\r\na=fingerprint:sha-256 BB:BB\r\n";
    for (const sdp of ["v=0\r\n", `${SDP}a=fingerprint:sha-256 EE:EE\r\n`, `${SDP}a=FINGERPRINT:sha-256 EE:EE\r\n`, moved]) {
      await expect(openDescription(JSON.stringify({ ...data, sdp }), ctx(), "offer", yes)).rejects.toThrow();
    }
    for (const junk of ["", "null", "{}", '{"sdp":1}']) {
      await expect(openDescription(junk, ctx(), "offer", yes)).rejects.toThrow();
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
    vi.mocked(pinOnce).mockImplementation(async (_u, _p, keys) => keys);
  });

  it("pins on first use and refuses when it can't check", async () => {
    await expect(trustsPeerKey("me", "conv", "peer", key)).resolves.toBe(true);
    expect(pinOnce).toHaveBeenCalledWith("me", "peer", [key]);
    vi.mocked(getConversationDevicesAction).mockResolvedValue({ ok: false, message: "no" });
    await expect(trustsPeerKey("me", "conv", "peer", key)).resolves.toBe(false);
  });

  it("keeps what another check pinned a moment earlier", async () => {
    vi.mocked(pinOnce).mockResolvedValue([toB64u(new Uint8Array(32))]);
    await expect(trustsPeerKey("me", "conv", "peer", key)).resolves.toBe(false);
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
