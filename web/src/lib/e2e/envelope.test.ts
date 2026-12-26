import { describe, expect, it } from "vitest";

import { toB64u } from "./bytes";
import {
  E2EError,
  decryptMessage,
  encryptMessage,
  generateDevice,
  generateEncKey,
  verifyDevice,
  type LocalDevice,
  type PublicDevice,
} from "./envelope";
import { safetyNumber } from "./safety";

async function device(id: string): Promise<LocalDevice> {
  return { deviceId: id, ...(await generateDevice()) };
}

const pub = (d: LocalDevice, userId: string): PublicDevice => ({
  id: d.deviceId,
  userId,
  identityKey: toB64u(d.identityPub),
  encKey: toB64u(d.encKeys[0]!.pub),
  encKeyId: d.encKeys[0]!.id,
  encKeySig: toB64u(d.encKeys[0]!.sig),
});

const MID = "d0000000-0000-4000-8000-000000000001";
const CONV = "c0000000-0000-4000-8000-000000000001";

describe("message envelopes", () => {
  it("reaches every listed device, including the sender's own", async () => {
    const [anaPhone, anaLaptop, ben] = [await device("a1"), await device("a2"), await device("b1")];
    const env = await encryptMessage({
      text: "héllo 👋",
      conversationId: CONV, messageId: MID,
      me: anaPhone,
      recipients: [pub(anaPhone, "ana"), pub(anaLaptop, "ana"), pub(ben, "ben")],
    });
    expect(env.startsWith("e2e1.")).toBe(true);
    expect(env).not.toContain("héllo");
    for (const d of [anaPhone, anaLaptop, ben]) {
      const out = await decryptMessage(env, CONV, MID, d);
      expect(out.text).toBe("héllo 👋");
      expect(out.senderIdentityKey).toBe(toB64u(anaPhone.identityPub));
    }
  });

  it("hides the exact length behind 256-byte buckets", async () => {
    const [a, b] = [await device("a"), await device("b")];
    const size = async (text: string) =>
      (await encryptMessage({ text, conversationId: CONV, messageId: MID, me: a, recipients: [pub(b, "b")] })).length;
    expect(await size("hi")).toBe(await size("a longer message that still fits"));
  });

  it("refuses other devices, other chats and any tampering", async () => {
    const [a, b, eve] = [await device("a"), await device("b"), await device("eve")];
    const env = await encryptMessage({ text: "secret", conversationId: CONV, messageId: MID, me: a, recipients: [pub(b, "b")] });

    await expect(decryptMessage(env, CONV, MID, eve)).rejects.toMatchObject({ code: "not-for-device" });
    await expect(decryptMessage(env, "c0000000-0000-4000-8000-000000000002", MID, b)).rejects.toBeInstanceOf(E2EError);

    const [, head, body] = env.split(".");
    const flipped = body!.slice(0, 10) + (body![10] === "A" ? "B" : "A") + body!.slice(11);
    await expect(decryptMessage(`e2e1.${head}.${flipped}`, CONV, MID, b)).rejects.toMatchObject({ code: "invalid" });
    await expect(decryptMessage("e2e1.garbage", CONV, MID, b)).rejects.toMatchObject({ code: "invalid" });
    // Replayed under another message ID: refused.
    await expect(decryptMessage(env, CONV, "d0000000-0000-4000-8000-000000000002", b)).rejects.toMatchObject({ code: "invalid" });
  });

  it("refuses a sender key that its identity did not sign", async () => {
    const [a, b, mallory] = [await device("a"), await device("b"), await device("m")];
    // Mallory claims Ana's identity but signs with her own key.
    const forged: LocalDevice = { ...mallory, identityPub: a.identityPub };
    const env = await encryptMessage({ text: "fake", conversationId: CONV, messageId: MID, me: forged, recipients: [pub(b, "b")] });
    await expect(decryptMessage(env, CONV, MID, b)).rejects.toMatchObject({ code: "invalid" });
  });

  it("still opens messages sent to an older key after rotation", async () => {
    const [a, b] = [await device("a"), await device("b")];
    const old = await encryptMessage({ text: "before", conversationId: CONV, messageId: MID, me: a, recipients: [pub(b, "b")] });
    b.encKeys.unshift(await generateEncKey(b.identityPriv, 2));
    expect((await decryptMessage(old, CONV, MID, b)).text).toBe("before");
    b.encKeys.pop(); // the old key is deleted after its window
    await expect(decryptMessage(old, CONV, MID, b)).rejects.toMatchObject({ code: "not-for-device" });
  });

  it("verifies device bundles", async () => {
    const d = pub(await device("x"), "u");
    expect(await verifyDevice(d)).toBe(true);
    expect(await verifyDevice({ ...d, encKeyId: d.encKeyId + 1 })).toBe(false);
    expect(await verifyDevice({ ...d, identityKey: toB64u(new Uint8Array(32)) })).toBe(false);
  });
});

describe("safety numbers", () => {
  it("are the same on both ends and change when a device changes", async () => {
    const k = async () => toB64u((await device("d")).identityPub);
    const [a1, a2, b1, extra] = [await k(), await k(), await k(), await k()];
    const fromAna = await safetyNumber([a1, a2], [b1]);
    expect(fromAna).toMatch(/^(\d{5} ){11}\d{5}$/);
    expect(await safetyNumber([b1], [a2, a1])).toBe(fromAna);
    expect(await safetyNumber([a1, a2], [b1, extra])).not.toBe(fromAna);
  });
});
