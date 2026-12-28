// The browser side of end-to-end encryption (ADR 0011): this device's keys,
// the public keys of the people in a chat, and encrypting and decrypting
// messages. One instance per signed-in user, shared by every component.

import {
  deleteDeviceAction,
  getConversationDevicesAction,
  publishDeviceAction,
} from "@/app/app/messages/actions";

import { toB64u } from "./bytes";
import {
  E2EError,
  decryptMessage,
  encryptMessage,
  generateDevice,
  generateEncKey,
  isEnvelope,
  sameKey,
  verifyDevice,
  type LocalEncKey,
  type PublicDevice,
} from "./envelope";
import {
  bindPeer,
  claimMessageId,
  deleteText,
  getPin,
  pinOnce,
  getText,
  loadDevice,
  putText,
  saveDevice,
  setPin,
  wipeUser,
  type DeviceRecord,
} from "./keystore";
import { closeAllFiles } from "./openFiles";
import { safetyNumber } from "./safety";

const DAY = 24 * 60 * 60 * 1000;
const ROTATE_AFTER = 7 * DAY;
const KEEP_OLD_KEYS = 30 * DAY;
const DEVICES_TTL = 30_000;

/** Which keys to keep, and whether to add a new one. Newest first. */
export function planKeys(keys: LocalEncKey[], now: number): { rotate: boolean; keep: LocalEncKey[] } {
  const newest = keys[0];
  return {
    rotate: !newest || now - newest.createdAt > ROTATE_AFTER,
    // The newest key always stays; older ones only for their decrypt window.
    keep: keys.filter((k, i) => i === 0 || now - k.createdAt <= KEEP_OLD_KEYS),
  };
}

export class NoPeerDevicesError extends Error {
  constructor() {
    super("no devices");
  }
}

/** The peer has a device this browser hasn't accepted yet. Sending waits for the user to check. */
export class KeyChangedError extends Error {
  constructor() {
    super("peer keys changed");
  }
}

export type Decoded =
  | { kind: "text"; text: string; verified: boolean }
  | { kind: "legacy"; text: string }
  | { kind: "unavailable"; reason: "not-for-device" | "invalid" | "no-device" };

let session: { userId: string; ready: Promise<DeviceRecord> } | null = null;
// Components can ask to decrypt before the provider starts encryption (child
// effects run first), so they wait for the start instead of failing.
// Wrapped in an object so `started` never adopts a rejection nobody awaits.
type Start = { ready: Promise<DeviceRecord> };
let signalStart: (s: Start) => void = () => {};
let started = new Promise<Start>((resolve) => (signalStart = resolve));
const results = new Map<string, Decoded>();
const pending = new Set<string>();
const devicesByConv = new Map<string, { at: number; devices: PublicDevice[] }>();
const listeners = new Set<() => void>();
/** Deleted messages, so a decrypt still running can't store their text again. */
const forgotten = new Set<string>();

const emit = () => listeners.forEach((l) => l());
export function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

async function setup(userId: string): Promise<DeviceRecord> {
  let rec = await loadDevice(userId);
  if (!rec) {
    const fresh = await generateDevice();
    const cacheKey = await crypto.subtle.generateKey({ name: "AES-GCM", length: 256 }, false, ["encrypt", "decrypt"]);
    rec = { userId, deviceId: "", ...fresh, cacheKey };
  } else {
    const plan = planKeys(rec.encKeys, Date.now());
    rec.encKeys = plan.rotate
      ? [await generateEncKey(rec.identityPriv, (rec.encKeys[0]?.id ?? 0) + 1), ...plan.keep]
      : plan.keep;
  }
  const k = rec.encKeys[0]!;
  const res = await publishDeviceAction({
    identityKey: toB64u(rec.identityPub),
    encKey: toB64u(k.pub),
    encKeyId: k.id,
    encKeySig: toB64u(k.sig),
  });
  if (!res.ok) throw new Error(res.message);
  rec.deviceId = res.device.id;
  await saveDevice(rec);
  return rec;
}

/**
 * Loads or creates this browser's device for `userId` and publishes its public
 * keys. Tabs take a lock so two tabs never rotate or create keys at once.
 */
export function startE2E(userId: string): Promise<DeviceRecord> {
  if (session?.userId === userId) return session.ready;
  results.clear();
  devicesByConv.clear();
  const ready = setupWithLock(userId);
  session = { userId, ready };
  signalStart({ ready });
  ready.catch(() => {
    // Let a later call retry, for example after a network error.
    if (session?.ready === ready) session = null;
  });
  return ready;
}

async function setupWithLock(userId: string): Promise<DeviceRecord> {
  const locks = typeof navigator !== "undefined" ? navigator.locks : undefined;
  if (!locks) return setup(userId);
  let rec: DeviceRecord | undefined;
  await locks.request(`holoraa-e2e:${userId}`, async () => {
    rec = await setup(userId);
  });
  if (!rec) throw new Error("encryption setup failed");
  return rec;
}

/** This browser's device, once encryption has started. */
export async function device(): Promise<DeviceRecord> {
  return session ? session.ready : (await started).ready;
}

/** Verified public devices of both people in a chat. Bad signatures are dropped. */
export async function conversationDevices(conversationId: string, fresh = false): Promise<PublicDevice[]> {
  const hit = devicesByConv.get(conversationId);
  if (!fresh && hit && Date.now() - hit.at < DEVICES_TTL) return hit.devices;
  const res = await getConversationDevicesAction(conversationId);
  if (!res.ok) throw new Error(res.message);
  const checked = await Promise.all(res.devices.map(async (d) => ((await verifyDevice(d)) ? d : null)));
  const devices = checked.filter((d): d is PublicDevice => d !== null);
  devicesByConv.set(conversationId, { at: Date.now(), devices });
  return devices;
}

export const peerKeysOf = (devices: PublicDevice[], peerId: string) =>
  devices.filter((d) => d.userId === peerId).map((d) => d.identityKey);

const allPinned = (keys: string[], pin: string[]) => keys.every((k) => pin.some((p) => sameKey(p, k)));

/**
 * Encrypts `text` for my devices and the peer's, and nobody else's. The first
 * time, the peer's keys are pinned; after that a key change stops the send
 * until the user checks the safety number (KeyChangedError).
 */
export async function encryptForConversation(
  conversationId: string,
  peerId: string,
  clientMessageId: string,
  text: string,
): Promise<string> {
  // A group has no one peer. Loaded on demand: groupClient imports from here.
  if (!peerId) return (await import("./groupClient")).encryptForGroup(conversationId, clientMessageId, text);
  const rec = await device();
  if (!(await bindPeer(rec.userId, conversationId, peerId))) {
    keyChange.forEach((l) => l(conversationId));
    throw new KeyChangedError();
  }
  const load = async (fresh: boolean) =>
    (await conversationDevices(conversationId, fresh)).filter((d) => d.userId === rec.userId || d.userId === peerId);
  let devices = await load(false);
  if (peerKeysOf(devices, peerId).length === 0) devices = await load(true);
  const theirs = peerKeysOf(devices, peerId);
  if (theirs.length === 0) throw new NoPeerDevicesError();
  if (!allPinned(theirs, await pinOnce(rec.userId, peerId, theirs))) {
    keyChange.forEach((l) => l(conversationId));
    throw new KeyChangedError();
  }
  const recipients = devices.some((d) => d.id === rec.deviceId)
    ? devices
    : [
        ...devices,
        {
          id: rec.deviceId,
          userId: rec.userId,
          identityKey: toB64u(rec.identityPub),
          encKey: toB64u(rec.encKeys[0]!.pub),
          encKeyId: rec.encKeys[0]!.id,
          encKeySig: toB64u(rec.encKeys[0]!.sig),
        },
      ];
  return encryptMessage({ text, conversationId, messageId: clientMessageId, me: rec, recipients });
}

const keyChange = new Set<(conversationId: string) => void>();
/** Called when a send stopped because the peer's keys changed. */
export function onKeyChange(listener: (conversationId: string) => void): () => void {
  keyChange.add(listener);
  return () => keyChange.delete(listener);
}

export interface MessageRef {
  id: string;
  senderId: string;
  content: string;
  clientMessageId: string;
  isOptimistic?: boolean;
  /** A temp chat message: its text is never stored in this browser. */
  temporary?: boolean;
}

const keyOf = (m: MessageRef) => (m.isOptimistic ? `opt:${m.clientMessageId}:${m.content}` : m.id);

/** The decoded message if it is known now, without waiting. Stable per message. */
export function peek(m: MessageRef): Decoded | null {
  const key = keyOf(m);
  const known = results.get(key);
  if (known) return known;
  if (m.isOptimistic) {
    const own: Decoded = { kind: "text", text: m.content, verified: true };
    results.set(key, own);
    return own;
  }
  if (!isEnvelope(m.content)) {
    const legacy: Decoded = { kind: "legacy", text: m.content };
    results.set(key, legacy);
    return legacy;
  }
  return null;
}

/**
 * Whether the sending device belongs to the sender. Once a peer's keys are
 * pinned, only the pin counts; the server's list is trusted on first use only.
 */
async function senderKnown(conversationId: string, rec: { userId: string }, senderId: string, identityKey: string) {
  const pinned = senderId === rec.userId ? null : await getPin(rec.userId, senderId);
  if (pinned !== null) return pinned.some((k) => sameKey(k, identityKey));
  // ponytail: own devices are trusted from the server list; see ADR 0011 for approving new own devices.
  return (await conversationDevices(conversationId).catch(() => [])).some(
    (d) => d.userId === senderId && sameKey(d.identityKey, identityKey),
  );
}

/**
 * The same rule for a call: is this identity key really the peer's? A first
 * contact pins what it trusts, and anything that can't be checked is refused.
 */
export async function trustsPeerKey(userId: string, conversationId: string, peerId: string, identityKey: string) {
  if (peerId === userId || !(await bindPeer(userId, conversationId, peerId))) return false;
  let pinned = await getPin(userId, peerId);
  if (pinned === null) {
    const devices = await conversationDevices(conversationId, true).catch(() => null);
    const keys = devices ? peerKeysOf(devices, peerId) : [];
    if (keys.length === 0) return false;
    pinned = await pinOnce(userId, peerId, keys);
  }
  return pinned.some((k) => sameKey(k, identityKey));
}

/** Decrypts in the background and notifies subscribers. Safe to call repeatedly. */
export async function decode(conversationId: string, m: MessageRef): Promise<void> {
  const key = keyOf(m);
  if (peek(m) || pending.has(key)) return;
  pending.add(key);
  let out: Decoded;
  try {
    const rec = await device();
    const ctx = { conversationId, senderId: m.senderId, clientMessageId: m.clientMessageId, messageId: m.id };
    const cached = await getText(rec, ctx);
    if (cached !== null) {
      // Cached only after it verified; the claim must still match.
      if (!(await claimMessageId(rec.userId, m.senderId, m.clientMessageId, m.id))) throw new E2EError("invalid");
      out = { kind: "text", text: cached, verified: true };
    } else {
      const d = await decryptMessage(m.content, conversationId, m.clientMessageId, rec);
      const verified = await senderKnown(conversationId, rec, m.senderId, d.senderIdentityKey);
      // Every message must match an existing claim; only authentic ones add a
      // claim, so junk can't block a real message's ID.
      if (!(await claimMessageId(rec.userId, m.senderId, m.clientMessageId, m.id, verified))) {
        throw new E2EError("invalid");
      }
      out = { kind: "text", text: d.text, verified };
      if (verified && !m.temporary && !forgotten.has(m.id)) await putText(rec, ctx, d.text);
    }
  } catch (err) {
    out = { kind: "unavailable", reason: err instanceof E2EError ? err.code : "no-device" };
  }
  pending.delete(key);
  results.set(key, out);
  emit();
}

/** Records the text of a message this device just sent, so it shows at once. */
export async function remember(
  conversationId: string,
  messageId: string,
  clientMessageId: string,
  text: string,
  temporary = false,
): Promise<void> {
  const rec = await device().catch(() => null);
  if (!rec) return;
  // If this ID was already claimed by another message, let normal decryption decide.
  if (!(await claimMessageId(rec.userId, rec.userId, clientMessageId, messageId).catch(() => false))) return;
  results.set(messageId, { kind: "text", text, verified: true });
  emit();
  if (temporary) return;
  await putText(rec, { conversationId, senderId: rec.userId, clientMessageId, messageId }, text).catch(() => {});
}

/** Drops a deleted message's text from memory and from this browser. */
export async function forget(messageId: string): Promise<void> {
  forgotten.add(messageId);
  results.delete(messageId);
  emit();
  if (session) await deleteText(session.userId, messageId).catch(() => {});
}

export interface PeerKeys {
  safetyNumber: string;
  /** The peer's identity keys behind this number; accept exactly these. */
  theirKeys: string[];
  /** True when the peer has a device this browser has not seen before. */
  changed: boolean;
  peerDeviceCount: number;
}

/** Safety number for a chat, and whether the peer's devices changed since last time. */
export async function peerKeys(conversationId: string, peerId: string): Promise<PeerKeys> {
  const rec = await device();
  const devices = await conversationDevices(conversationId, true);
  const samePeer = await bindPeer(rec.userId, conversationId, peerId);
  const mine = peerKeysOf(devices, rec.userId);
  const theirs = peerKeysOf(devices, peerId);
  const pinned = theirs.length > 0 ? await pinOnce(rec.userId, peerId, theirs) : await getPin(rec.userId, peerId);
  const changed = !samePeer || (pinned !== null && !allPinned(theirs, pinned));
  return { safetyNumber: await safetyNumber(mine, theirs), theirKeys: theirs, changed, peerDeviceCount: theirs.length };
}

/** Accepts the peer keys the user just compared, and only those. */
export async function acceptPeerKeys(peerId: string, theirKeys: string[]): Promise<void> {
  const rec = await device();
  await setPin(rec.userId, peerId, theirKeys);
}

/**
 * Removes this browser's keys and cached texts. With `unregister`, the device
 * is also removed from the server so nobody encrypts to it (sign out).
 */
export async function wipeDevice(userId: string, unregister: boolean): Promise<void> {
  const rec = await loadDevice(userId).catch(() => undefined);
  if (unregister && rec?.deviceId) await deleteDeviceAction(rec.deviceId).catch(() => {});
  closeAllFiles();
  await wipeUser(userId).catch(() => {});
  await import("./groupClient").then((g) => g.forgetGroups()).catch(() => {});
  if (session?.userId === userId) {
    session = null;
    started = new Promise<Start>((resolve) => (signalStart = resolve));
  }
  results.clear();
  devicesByConv.clear();
  emit();
}
