// HPKE (RFC 9180), authenticated mode only, single-shot, one cipher suite:
// DHKEM(X25519, HKDF-SHA256), HKDF-SHA256, AES-128-GCM.
// Built on WebCrypto only. Checked against RFC 9180 test vector A.1.3.

import { concat, i2osp, utf8 } from "./bytes";

const subtle = globalThis.crypto.subtle;

const KEM_ID = 0x0020;
const KDF_ID = 0x0001;
const AEAD_ID = 0x0001;
const MODE_AUTH = 0x02;
const N_SECRET = 32;
const N_K = 16;
const N_N = 12;

const SUITE_KEM = concat(utf8("KEM"), i2osp(KEM_ID, 2));
const SUITE_HPKE = concat(utf8("HPKE"), i2osp(KEM_ID, 2), i2osp(KDF_ID, 2), i2osp(AEAD_ID, 2));
const V1 = utf8("HPKE-v1");
const EMPTY = new Uint8Array(0);

async function hmac(key: Uint8Array<ArrayBuffer>, data: Uint8Array<ArrayBuffer>): Promise<Uint8Array<ArrayBuffer>> {
  const k = await subtle.importKey("raw", key, { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  return new Uint8Array(await subtle.sign("HMAC", k, data));
}

// HKDF-Extract with an empty salt means a salt of HashLen zero bytes (RFC 5869);
// WebCrypto refuses zero-length HMAC keys, and HMAC treats both the same.
const extract = (salt: Uint8Array<ArrayBuffer>, ikm: Uint8Array<ArrayBuffer>) =>
  hmac(salt.length ? salt : new Uint8Array(32), ikm);

async function expand(prk: Uint8Array<ArrayBuffer>, info: Uint8Array<ArrayBuffer>, length: number) {
  const blocks: Uint8Array[] = [];
  let t: Uint8Array<ArrayBuffer> = new Uint8Array(0);
  for (let i = 1, have = 0; have < length; i++) {
    t = await hmac(prk, concat(t, info, Uint8Array.of(i)));
    blocks.push(t);
    have += t.length;
  }
  return concat(...blocks).slice(0, length);
}

const labeledExtract = (suite: Uint8Array, salt: Uint8Array<ArrayBuffer>, label: string, ikm: Uint8Array) =>
  extract(salt, concat(V1, suite, utf8(label), ikm));

const labeledExpand = (suite: Uint8Array, prk: Uint8Array<ArrayBuffer>, label: string, info: Uint8Array, length: number) =>
  expand(prk, concat(i2osp(length, 2), V1, suite, utf8(label), info), length);

export const importX25519Public = (raw: Uint8Array<ArrayBuffer>) =>
  subtle.importKey("raw", raw, { name: "X25519" }, true, []);

async function dh(priv: CryptoKey, pubRaw: Uint8Array<ArrayBuffer>): Promise<Uint8Array> {
  // WebCrypto throws on an all-zero result (small-order point), as RFC 9180 requires.
  const pub = await importX25519Public(pubRaw);
  return new Uint8Array(await subtle.deriveBits({ name: "X25519", public: pub }, priv, 256));
}

async function extractAndExpand(dhBytes: Uint8Array, kemContext: Uint8Array) {
  const eaePrk = await labeledExtract(SUITE_KEM, EMPTY, "eae_prk", dhBytes);
  return labeledExpand(SUITE_KEM, eaePrk, "shared_secret", kemContext, N_SECRET);
}

async function authEncap(
  pkR: Uint8Array<ArrayBuffer>,
  skS: CryptoKey,
  pkS: Uint8Array,
  ephemeral?: CryptoKeyPair,
): Promise<{ sharedSecret: Uint8Array<ArrayBuffer>; enc: Uint8Array }> {
  const e = ephemeral ?? ((await subtle.generateKey({ name: "X25519" }, false, ["deriveBits"])) as CryptoKeyPair);
  const enc = new Uint8Array(await subtle.exportKey("raw", e.publicKey));
  const dhBytes = concat(await dh(e.privateKey, pkR), await dh(skS, pkR));
  return { sharedSecret: await extractAndExpand(dhBytes, concat(enc, pkR, pkS)), enc };
}

async function authDecap(enc: Uint8Array<ArrayBuffer>, skR: CryptoKey, pkR: Uint8Array, pkS: Uint8Array<ArrayBuffer>) {
  const dhBytes = concat(await dh(skR, enc), await dh(skR, pkS));
  return extractAndExpand(dhBytes, concat(enc, pkR, pkS));
}

async function keySchedule(sharedSecret: Uint8Array<ArrayBuffer>, info: Uint8Array) {
  const pskIdHash = await labeledExtract(SUITE_HPKE, EMPTY, "psk_id_hash", EMPTY);
  const infoHash = await labeledExtract(SUITE_HPKE, EMPTY, "info_hash", info);
  const context = concat(Uint8Array.of(MODE_AUTH), pskIdHash, infoHash);
  const secret = await labeledExtract(SUITE_HPKE, sharedSecret, "secret", EMPTY);
  return {
    key: await labeledExpand(SUITE_HPKE, secret, "key", context, N_K),
    baseNonce: await labeledExpand(SUITE_HPKE, secret, "base_nonce", context, N_N),
  };
}

async function aead(op: "encrypt" | "decrypt", key: Uint8Array<ArrayBuffer>, nonce: Uint8Array<ArrayBuffer>, aad: Uint8Array<ArrayBuffer>, data: Uint8Array<ArrayBuffer>) {
  const k = await subtle.importKey("raw", key, { name: "AES-GCM" }, false, [op]);
  const params = { name: "AES-GCM", iv: nonce, additionalData: aad };
  return new Uint8Array(op === "encrypt" ? await subtle.encrypt(params, k, data) : await subtle.decrypt(params, k, data));
}

/** SealAuth: encrypts `pt` to the recipient key, authenticated by the sender's static key. */
export async function sealAuth(input: {
  pkR: Uint8Array<ArrayBuffer>;
  skS: CryptoKey;
  pkS: Uint8Array;
  info: Uint8Array;
  aad: Uint8Array<ArrayBuffer>;
  pt: Uint8Array<ArrayBuffer>;
}): Promise<{ enc: Uint8Array; ct: Uint8Array }> {
  const { sharedSecret, enc } = await authEncap(input.pkR, input.skS, input.pkS);
  const { key, baseNonce } = await keySchedule(sharedSecret, input.info);
  return { enc, ct: await aead("encrypt", key, baseNonce, input.aad, input.pt) };
}

/** OpenAuth: decrypts and authenticates; throws if anything does not match. */
export async function openAuth(input: {
  enc: Uint8Array<ArrayBuffer>;
  skR: CryptoKey;
  pkR: Uint8Array;
  pkS: Uint8Array<ArrayBuffer>;
  info: Uint8Array;
  aad: Uint8Array<ArrayBuffer>;
  ct: Uint8Array<ArrayBuffer>;
}): Promise<Uint8Array> {
  const sharedSecret = await authDecap(input.enc, input.skR, input.pkR, input.pkS);
  const { key, baseNonce } = await keySchedule(sharedSecret, input.info);
  return aead("decrypt", key, baseNonce, input.aad, input.ct);
}

/** Internals exposed only for the RFC test vector. */
export const hpkeInternals = { authEncap, authDecap, keySchedule };
