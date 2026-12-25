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

/** Decrypted texts are kept encrypted at rest so old messages stay readable after key rotation. */
export async function putText(rec: DeviceRecord, messageId: string, text: string): Promise<void> {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const ct = await crypto.subtle.encrypt({ name: "AES-GCM", iv }, rec.cacheKey, new TextEncoder().encode(text));
  const row: CachedText = { key: `${rec.userId}:${messageId}`, iv, ct };
  await run("texts", "readwrite", (s) => s.put(row));
}

export async function getText(rec: DeviceRecord, messageId: string): Promise<string | null> {
  const row = await run<CachedText | undefined>("texts", "readonly", (s) => s.get(`${rec.userId}:${messageId}`));
  if (!row) return null;
  try {
    const pt = await crypto.subtle.decrypt({ name: "AES-GCM", iv: row.iv }, rec.cacheKey, row.ct);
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

/** The peer a chat was first seen with. A chat never changes its peer, so a different one is a key change. */
export async function bindPeer(userId: string, conversationId: string, peerId: string): Promise<boolean> {
  const key = `${userId}:conv:${conversationId}`;
  const row = await run<{ key: string; peerId: string } | undefined>("seen", "readonly", (s) => s.get(key));
  if (row) return row.peerId === peerId;
  await run("seen", "readwrite", (s) => s.put({ key, peerId }));
  return true;
}

/**
 * Records which message carries a sender's client message ID. False if another
 * message already did: the server replayed it.
 */
export async function claimMessageId(userId: string, senderId: string, clientMessageId: string, messageId: string): Promise<boolean> {
  const key = `${userId}:msg:${senderId}:${clientMessageId}`;
  const row = await run<{ key: string; messageId: string } | undefined>("seen", "readonly", (s) => s.get(key));
  if (row) return row.messageId === messageId;
  await run("seen", "readwrite", (s) => s.put({ key, messageId }));
  return true;
}
