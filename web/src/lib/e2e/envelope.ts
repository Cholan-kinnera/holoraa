// Message envelopes (ADR 0011). One AES-256-GCM content key per message,
// sealed with HPKE mode_auth to every device of both people.
// Wire form: "e2e1." + base64url(JSON header) + "." + base64url(ciphertext).

import { concat, equalBytes, fromB64u, fromUtf8, i2osp, toB64u, utf8 } from "./bytes";
import { openAuth, sealAuth } from "./hpke";

const subtle = globalThis.crypto.subtle;

export const ENVELOPE_PREFIX = "e2e1.";
const SIG_CONTEXT = utf8("holoraa/e2e/v1/enc-key");
const KEY_INFO = "holoraa/e2e/v1/key/";
const MSG_AAD = "holoraa/e2e/v1/msg/";
const PAD_BLOCK = 256;

/** A device's public keys as the server lists them (base64url). */
export interface PublicDevice {
  id: string;
  userId: string;
  identityKey: string;
  encKey: string;
  encKeyId: number;
  encKeySig: string;
}

export interface LocalEncKey {
  id: number;
  priv: CryptoKey;
  pub: Uint8Array<ArrayBuffer>;
  sig: Uint8Array<ArrayBuffer>;
  createdAt: number;
}

/** This browser's device: non-extractable private keys plus their public halves. */
export interface LocalDevice {
  deviceId: string;
  identityPriv: CryptoKey;
  identityPub: Uint8Array<ArrayBuffer>;
  /** Newest first. The first one encrypts; older ones only decrypt. */
  encKeys: LocalEncKey[];
}

export type E2EErrorCode = "not-for-device" | "invalid";

export class E2EError extends Error {
  constructor(readonly code: E2EErrorCode) {
    super(code === "not-for-device" ? "This message was not encrypted for this device." : "This message could not be decrypted.");
  }
}

interface Header {
  v: 1;
  /** Sender device ID, identity key, encryption key, its ID and signature. */
  d: string;
  ik: string;
  ek: string;
  eki: number;
  sig: string;
  /** Content IV. */
  iv: string;
  /** One sealed content key per recipient device: [deviceId, keyId, enc, wrapped]. */
  k: [string, number, string, string][];
}

export const encKeySignedBytes = (keyId: number, encPub: Uint8Array) => concat(SIG_CONTEXT, i2osp(keyId, 4), encPub);

export async function signEncKey(identityPriv: CryptoKey, keyId: number, encPub: Uint8Array) {
  return new Uint8Array(await subtle.sign({ name: "Ed25519" }, identityPriv, encKeySignedBytes(keyId, encPub)));
}

async function verifySig(identityPub: Uint8Array<ArrayBuffer>, keyId: number, encPub: Uint8Array, sig: Uint8Array<ArrayBuffer>) {
  if (identityPub.length !== 32 || encPub.length !== 32 || sig.length !== 64) return false;
  const key = await subtle.importKey("raw", identityPub, { name: "Ed25519" }, false, ["verify"]);
  return subtle.verify({ name: "Ed25519" }, key, sig, encKeySignedBytes(keyId, encPub));
}

/** True when the device's encryption key is signed by its identity key. */
export async function verifyDevice(d: PublicDevice): Promise<boolean> {
  try {
    return await verifySig(fromB64u(d.identityKey), d.encKeyId, fromB64u(d.encKey), fromB64u(d.encKeySig));
  } catch {
    return false;
  }
}

/** Length-prefixed and zero-padded to a multiple of 256 bytes, so the server sees only a size bucket. */
function pad(text: Uint8Array): Uint8Array<ArrayBuffer> {
  const total = Math.ceil((text.length + 4) / PAD_BLOCK) * PAD_BLOCK;
  const out = new Uint8Array(total);
  out.set(i2osp(text.length, 4), 0);
  out.set(text, 4);
  return out;
}

function unpad(padded: Uint8Array): Uint8Array {
  if (padded.length < 4 || padded.length % PAD_BLOCK !== 0) throw new E2EError("invalid");
  const n = ((padded[0]! << 24) >>> 0) + (padded[1]! << 16) + (padded[2]! << 8) + padded[3]!;
  if (n > padded.length - 4) throw new E2EError("invalid");
  return padded.slice(4, 4 + n);
}

// Binds the ciphertext to its chat, sender device and client message ID, so the
// server can't replay it as another message (the ID is unique per sender and chat).
const contentAad = (conversationId: string, messageId: string, senderDeviceId: string, ek: Uint8Array) =>
  concat(utf8(MSG_AAD + conversationId + "/" + messageId + "/" + senderDeviceId + "/"), ek);

/**
 * Encrypts `text` for every recipient device. Pass only devices that passed
 * verifyDevice. Include this device too, so the sender can read its own history.
 */
export async function encryptMessage(input: {
  text: string;
  conversationId: string;
  /** The message's clientMessageId. */
  messageId: string;
  me: LocalDevice;
  recipients: PublicDevice[];
}): Promise<string> {
  const mine = input.me.encKeys[0];
  if (!mine) throw new Error("no encryption key");
  const contentKey = crypto.getRandomValues(new Uint8Array(32));
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const ck = await subtle.importKey("raw", contentKey, { name: "AES-GCM" }, false, ["encrypt"]);
  const ct = await subtle.encrypt(
    { name: "AES-GCM", iv, additionalData: contentAad(input.conversationId, input.messageId, input.me.deviceId, mine.pub) },
    ck,
    pad(utf8(input.text)),
  );
  const info = utf8(KEY_INFO + input.conversationId);
  const keys: Header["k"] = [];
  for (const r of input.recipients) {
    const sealed = await sealAuth({
      pkR: fromB64u(r.encKey),
      skS: mine.priv,
      pkS: mine.pub,
      info,
      aad: utf8(r.id),
      pt: contentKey,
    });
    keys.push([r.id, r.encKeyId, toB64u(sealed.enc), toB64u(sealed.ct)]);
  }
  const header: Header = {
    v: 1,
    d: input.me.deviceId,
    ik: toB64u(input.me.identityPub),
    ek: toB64u(mine.pub),
    eki: mine.id,
    sig: toB64u(mine.sig),
    iv: toB64u(iv),
    k: keys,
  };
  return ENVELOPE_PREFIX + toB64u(utf8(JSON.stringify(header))) + "." + toB64u(ct);
}

export const isEnvelope = (content: string) => content.startsWith(ENVELOPE_PREFIX);

function parse(envelope: string): { header: Header; ct: Uint8Array<ArrayBuffer> } {
  const parts = envelope.slice(ENVELOPE_PREFIX.length).split(".");
  if (!isEnvelope(envelope) || parts.length !== 2) throw new E2EError("invalid");
  try {
    const header = JSON.parse(fromUtf8(fromB64u(parts[0]!))) as Header;
    if (header.v !== 1 || !Array.isArray(header.k) || typeof header.d !== "string") throw new E2EError("invalid");
    return { header, ct: fromB64u(parts[1]!) };
  } catch {
    throw new E2EError("invalid");
  }
}

/** The device IDs an envelope was sealed to. Unverified: only for deciding whether to seal again. */
export function sealedTo(envelope: string): string[] {
  try {
    return parse(envelope).header.k.map((k) => k[0]);
  } catch {
    return [];
  }
}

export interface Decrypted {
  text: string;
  /** The sender device's identity key (base64url). Check it belongs to the sender. */
  senderIdentityKey: string;
  senderDeviceId: string;
}

/** Decrypts an envelope addressed to this device. Throws E2EError otherwise. */
export async function decryptMessage(
  envelope: string,
  conversationId: string,
  messageId: string,
  me: LocalDevice,
): Promise<Decrypted> {
  const { header, ct } = parse(envelope);
  const entry = header.k.find((k) => k[0] === me.deviceId);
  if (!entry) throw new E2EError("not-for-device");
  const mine = me.encKeys.find((k) => k.id === entry[1]);
  if (!mine) throw new E2EError("not-for-device");
  try {
    const ek = fromB64u(header.ek);
    if (!(await verifySig(fromB64u(header.ik), header.eki, ek, fromB64u(header.sig)))) throw new E2EError("invalid");
    const contentKey = await openAuth({
      enc: fromB64u(entry[2]),
      skR: mine.priv,
      pkR: mine.pub,
      pkS: ek,
      info: utf8(KEY_INFO + conversationId),
      aad: utf8(me.deviceId),
      ct: fromB64u(entry[3]),
    });
    const ck = await subtle.importKey("raw", contentKey as Uint8Array<ArrayBuffer>, { name: "AES-GCM" }, false, ["decrypt"]);
    const padded = await subtle.decrypt(
      { name: "AES-GCM", iv: fromB64u(header.iv), additionalData: contentAad(conversationId, messageId, header.d, ek) },
      ck,
      ct,
    );
    return { text: fromUtf8(unpad(new Uint8Array(padded))), senderIdentityKey: header.ik, senderDeviceId: header.d };
  } catch (err) {
    if (err instanceof E2EError) throw err;
    throw new E2EError("invalid");
  }
}

/** Generates a fresh device: Ed25519 identity and a first X25519 key, all private halves non-extractable. */
export async function generateDevice(): Promise<Omit<LocalDevice, "deviceId">> {
  const identity = (await subtle.generateKey({ name: "Ed25519" }, false, ["sign", "verify"])) as CryptoKeyPair;
  const identityPub = new Uint8Array(await subtle.exportKey("raw", identity.publicKey));
  return { identityPriv: identity.privateKey, identityPub, encKeys: [await generateEncKey(identity.privateKey, 1)] };
}

export async function generateEncKey(identityPriv: CryptoKey, id: number): Promise<LocalEncKey> {
  const kp = (await subtle.generateKey({ name: "X25519" }, false, ["deriveBits"])) as CryptoKeyPair;
  const pub = new Uint8Array(await subtle.exportKey("raw", kp.publicKey));
  return { id, priv: kp.privateKey, pub, sig: await signEncKey(identityPriv, id, pub), createdAt: Date.now() };
}

/** Same bytes on both ends: identity keys compared in constant time. */
export const sameKey = (a: string, b: string) => {
  try {
    return equalBytes(fromB64u(a), fromB64u(b));
  } catch {
    return false;
  }
};
