// IndexedDB storage for this browser's keys (ADR 0011). CryptoKey objects are
// stored as they are: non-extractable keys stay non-extractable, so scripts
// can use them but never read their bytes.

import type { LocalEncKey } from "./envelope";

const DB_NAME = "holoraa-e2e";
const DB_VERSION = 2;

export interface DeviceRecord {
  userId: string;
  deviceId: string;
  identityPriv: CryptoKey;
  identityPub: Uint8Array<ArrayBuffer>;
  encKeys: LocalEncKey[];
  /** Encrypts the local plaintext cache. Non-extractable AES-GCM. */
  cacheKey: CryptoKey;
}

interface CachedText {
  key: string;
  iv: Uint8Array<ArrayBuffer>;
  ct: ArrayBuffer;
}

interface Pin {
  key: string;
  identityKeys: string[];
}

let dbPromise: Promise<IDBDatabase> | null = null;

function db(): Promise<IDBDatabase> {
  dbPromise ??= new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const d = req.result;
      for (const [name, keyPath] of [["devices", "userId"], ["texts", "key"], ["pins", "key"], ["seen", "key"]] as const) {
        if (!d.objectStoreNames.contains(name)) d.createObjectStore(name, { keyPath });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
  return dbPromise;
}

async function run<T>(store: string, mode: IDBTransactionMode, op: (s: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  const d = await db();
  return new Promise((resolve, reject) => {
    const req = op(d.transaction(store, mode).objectStore(store));
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

export const loadDevice = (userId: string) =>
  run<DeviceRecord | undefined>("devices", "readonly", (s) => s.get(userId));

export const saveDevice = (rec: DeviceRecord) => run("devices", "readwrite", (s) => s.put(rec));

/** Removes this user's keys, cached texts and pins from this browser. */
export async function wipeUser(userId: string): Promise<void> {
  await run("devices", "readwrite", (s) => s.delete(userId));
  const range = IDBKeyRange.bound(`${userId}:`, `${userId}:\uffff`);
  await run("texts", "readwrite", (s) => s.delete(range));
  await run("pins", "readwrite", (s) => s.delete(range));
  await run("seen", "readwrite", (s) => s.delete(range));
}

/** Where a cached text came from; bound into its encryption so it can't be re-labelled. */
export interface TextContext {
  conversationId: string;
  senderId: string;
  clientMessageId: string;
  messageId: string;
}

const textAad = (c: TextContext) =>
  new TextEncoder().encode(JSON.stringify([c.conversationId, c.senderId, c.clientMessageId, c.messageId]));

/** Decrypted texts are kept encrypted at rest so old messages stay readable after key rotation. */
export async function putText(rec: DeviceRecord, c: TextContext, text: string): Promise<void> {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const ct = await crypto.subtle.encrypt(
    { name: "AES-GCM", iv, additionalData: textAad(c) },
    rec.cacheKey,
    new TextEncoder().encode(text),
  );
  const row: CachedText = { key: `${rec.userId}:${c.messageId}`, iv, ct };
  await run("texts", "readwrite", (s) => s.put(row));
}

/** The cached text, or null if missing or stored under a different chat, sender or ID. */
export async function getText(rec: DeviceRecord, c: TextContext): Promise<string | null> {
  const row = await run<CachedText | undefined>("texts", "readonly", (s) => s.get(`${rec.userId}:${c.messageId}`));
  if (!row) return null;
  try {
    const pt = await crypto.subtle.decrypt({ name: "AES-GCM", iv: row.iv, additionalData: textAad(c) }, rec.cacheKey, row.ct);
    return new TextDecoder().decode(pt);
  } catch {
    return null;
  }
}

export const deleteText = (userId: string, messageId: string) =>
  run("texts", "readwrite", (s) => s.delete(`${userId}:${messageId}`));

export async function getPin(userId: string, peerId: string): Promise<string[] | null> {
  const row = await run<Pin | undefined>("pins", "readonly", (s) => s.get(`${userId}:${peerId}`));
  return row?.identityKeys ?? null;
}

export const setPin = (userId: string, peerId: string, identityKeys: string[]) =>
  run("pins", "readwrite", (s) => s.put({ key: `${userId}:${peerId}`, identityKeys: [...identityKeys].sort() }));

/**
 * Whether a key that signed a member list or a card is one accepted for that
 * person. Replaced keys don't count: one may have been the server's own.
 */
export async function signerTrust(userId: string, peerId: string, identityKey: string): Promise<"yes" | "no" | "unknown"> {
  const row = await run<Pin | undefined>("pins", "readonly", (s) => s.get(`${userId}:${peerId}`));
  if (!row) return "unknown";
  return row.identityKeys.includes(identityKey) ? "yes" : "no";
}

/**
 * Pins a peer's keys unless some are pinned already, and returns what is pinned.
 * One transaction, so two first contacts at once can't each pin their own.
 */
export async function pinOnce(userId: string, peerId: string, identityKeys: string[]): Promise<string[]> {
  const d = await db();
  return new Promise((resolve, reject) => {
    const tx = d.transaction("pins", "readwrite");
    const store = tx.objectStore("pins");
    const key = `${userId}:${peerId}`;
    let pinned = [...identityKeys].sort();
    const get = store.get(key);
    get.onsuccess = () => {
      const row = get.result as Pin | undefined;
      if (row) pinned = row.identityKeys;
      else store.put({ key, identityKeys: pinned });
    };
    tx.oncomplete = () => resolve(pinned);
    tx.onerror = () => reject(tx.error);
  });
}

/** Stores `value` under `key` unless one is there; true if the stored value is `value`. One transaction, so no race. */
async function claimOnce(key: string, value: string, write = true): Promise<boolean> {
  const d = await db();
  return new Promise((resolve, reject) => {
    const tx = d.transaction("seen", "readwrite");
    const store = tx.objectStore("seen");
    let same = true;
    const get = store.get(key);
    get.onsuccess = () => {
      const row = get.result as { key: string; value: string } | undefined;
      if (row) same = row.value === value;
      else if (write) store.put({ key, value });
    };
    tx.oncomplete = () => resolve(same);
    tx.onerror = () => reject(tx.error);
  });
}

/** The peer a chat was first seen with. A chat never changes its peer, so a different one is a key change. */
export const bindPeer = (userId: string, conversationId: string, peerId: string) =>
  claimOnce(`${userId}:conv:${conversationId}`, peerId);

/**
 * Records which message carries a sender's client message ID. False if another
 * message already did: the server replayed it.
 */
export const claimMessageId = (
  userId: string,
  senderId: string,
  clientMessageId: string,
  messageId: string,
  /** False: only check an existing claim, add none (for unverified messages). */
  write = true,
) => claimOnce(`${userId}:msg:${senderId}:${clientMessageId}`, messageId, write);

/** What this phone believes about a group: the newest list it followed and the last card it could open. */
export interface GroupState {
  roster: { body: string; signature: string; identityKey: string } | null;
  card: { n: number; name: string; picture: string; signed: string } | null;
  /** Everyone who has been on a list this phone followed. */
  ever?: string[];
  /** The stored list was made here or checked against an earlier one, not just taken on the server's word. */
  verified?: boolean;
}

// Kept in "seen" under the user's prefix, so wiping the user removes it too.
export async function getGroupState(userId: string, groupId: string): Promise<GroupState> {
  const row = await run<{ key: string; value: GroupState } | undefined>("seen", "readonly", (s) => s.get(`${userId}:group:${groupId}`));
  return row?.value ?? { roster: null, card: null };
}

export const setGroupState = (userId: string, groupId: string, value: GroupState) =>
  run("seen", "readwrite", (s) => s.put({ key: `${userId}:group:${groupId}`, value }));
