import { describe, expect, it } from "vitest";

import { fromHex, toB64u, toHex, utf8 } from "./bytes";
import { hpkeInternals, openAuth, sealAuth } from "./hpke";

const subtle = globalThis.crypto.subtle;

// RFC 9180, Appendix A.1.3: DHKEM(X25519, HKDF-SHA256), HKDF-SHA256, AES-128-GCM, mode_auth.
const V = {
  info: "4f6465206f6e2061204772656369616e2055726e",
  pkEm: "23fb952571a14a25e3d678140cd0e5eb47a0961bb18afcf85896e5453c312e76",
  skEm: "ff4442ef24fbc3c1ff86375b0be1e77e88a0de1e79b30896d73411c5ff4c3518",
  pkRm: "1632d5c2f71c2b38d0a8fcc359355200caa8b1ffdf28618080466c909cb69b2e",
  skRm: "fdea67cf831f1ca98d8e27b1f6abeb5b7745e9d35348b80fa407ff6958f9137e",
  pkSm: "8b0c70873dc5aecb7f9ee4e62406a397b350e57012be45cf53b7105ae731790b",
  skSm: "dc4a146313cce60a278a5323d321f051c5707e9c45ba21a3479fecdf76fc69dd",
  enc: "23fb952571a14a25e3d678140cd0e5eb47a0961bb18afcf85896e5453c312e76",
  sharedSecret: "2d6db4cf719dc7293fcbf3fa64690708e44e2bebc81f84608677958c0d4448a7",
  key: "b062cb2c4dd4bca0ad7c7a12bbc341e6",
  baseNonce: "a1bc314c1942ade7051ffed0",
  pt: "4265617574792069732074727574682c20747275746820626561757479",
  aad0: "436f756e742d30",
  ct0:
    "5fd92cc9d46dbf8943e72a07e42f363ed5f721212cd90bcfd072bfd9f44e06b80fd17824947496e21b680c141b",
};

async function importPair(skHex: string, pkHex: string): Promise<CryptoKeyPair> {
  const jwk = { kty: "OKP", crv: "X25519", d: toB64u(fromHex(skHex)), x: toB64u(fromHex(pkHex)) };
  const privateKey = await subtle.importKey("jwk", jwk, { name: "X25519" }, false, ["deriveBits"]);
  const publicKey = await subtle.importKey("raw", fromHex(pkHex), { name: "X25519" }, true, []);
  return { privateKey, publicKey };
}

describe("HPKE mode_auth (RFC 9180 A.1.3)", () => {
  it("matches the RFC test vector for encap, key schedule and seal", async () => {
    const e = await importPair(V.skEm, V.pkEm);
    const s = await importPair(V.skSm, V.pkSm);
    const r = await importPair(V.skRm, V.pkRm);

    const { sharedSecret, enc } = await hpkeInternals.authEncap(fromHex(V.pkRm), s.privateKey, fromHex(V.pkSm), e);
    expect(toHex(enc)).toBe(V.enc);
    expect(toHex(sharedSecret)).toBe(V.sharedSecret);

    const decap = await hpkeInternals.authDecap(fromHex(V.enc), r.privateKey, fromHex(V.pkRm), fromHex(V.pkSm));
    expect(toHex(decap)).toBe(V.sharedSecret);

    const { key, baseNonce } = await hpkeInternals.keySchedule(sharedSecret, fromHex(V.info));
    expect(toHex(key)).toBe(V.key);
    expect(toHex(baseNonce)).toBe(V.baseNonce);

    const pt = await openAuth({
      enc: fromHex(V.enc),
      skR: r.privateKey,
      pkR: fromHex(V.pkRm),
      pkS: fromHex(V.pkSm),
      info: fromHex(V.info),
      aad: fromHex(V.aad0),
      ct: fromHex(V.ct0),
    });
    expect(toHex(pt)).toBe(V.pt);
  });

  it("round-trips and rejects a wrong sender, recipient, aad or tampered ciphertext", async () => {
    const gen = async () => {
      const kp = (await subtle.generateKey({ name: "X25519" }, false, ["deriveBits"])) as CryptoKeyPair;
      return { kp, pub: new Uint8Array(await subtle.exportKey("raw", kp.publicKey)) };
    };
    const [r, s, other] = [await gen(), await gen(), await gen()];
    const info = utf8("info");
    const aad = utf8("aad");
    const sealed = await sealAuth({ pkR: r.pub, skS: s.kp.privateKey, pkS: s.pub, info, aad, pt: utf8("hello") });
    const open = (o: Partial<Parameters<typeof openAuth>[0]>) =>
      openAuth({ enc: new Uint8Array(sealed.enc), skR: r.kp.privateKey, pkR: r.pub, pkS: s.pub, info, aad, ct: new Uint8Array(sealed.ct), ...o });

    expect(new TextDecoder().decode(await open({}))).toBe("hello");
    await expect(open({ pkS: other.pub })).rejects.toThrow();
    await expect(open({ skR: other.kp.privateKey, pkR: other.pub })).rejects.toThrow();
    await expect(open({ aad: utf8("other") })).rejects.toThrow();
    const bad = new Uint8Array(sealed.ct);
    bad[0]! ^= 1;
    await expect(open({ ct: bad })).rejects.toThrow();
  });
});
