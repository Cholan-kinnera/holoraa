// Files for a chat (photos, voice notes): locked in the browser with a key of
// their own. The key travels inside the end-to-end encrypted message, so
// whoever stores the file holds only scrambled bytes.
// Form: 12-byte IV, then AES-256-GCM over a 4-byte length, the file and zeros.

import { concat, fromB64u, i2osp, toB64u, utf8 } from "./bytes";
import { E2EError } from "./envelope";

const subtle = globalThis.crypto.subtle;
const AAD = utf8("holoraa/e2e/v1/file");
const IV = 12;
const TAG = 16;
/** Sizes are rounded up to this, so the store sees only a rough size. */
const BLOCK = 16 * 1024;

export async function lockFile(file: Uint8Array): Promise<{ key: string; locked: Uint8Array<ArrayBuffer> }> {
  const raw = crypto.getRandomValues(new Uint8Array(32));
  const iv = crypto.getRandomValues(new Uint8Array(IV));
  const key = await subtle.importKey("raw", raw, "AES-GCM", false, ["encrypt"]);
  const padded = new Uint8Array(Math.ceil((file.length + 4) / BLOCK) * BLOCK);
  padded.set(i2osp(file.length, 4));
  padded.set(file, 4);
  const ct = await subtle.encrypt({ name: "AES-GCM", iv, additionalData: AAD }, key, padded);
  return { key: toB64u(raw), locked: concat(iv, new Uint8Array(ct)) };
}

/** Throws E2EError if the key is wrong or a single byte was changed. */
export async function unlockFile(locked: Uint8Array<ArrayBuffer>, key: string): Promise<Uint8Array<ArrayBuffer>> {
  try {
    const raw = fromB64u(key);
    if (raw.length !== 32 || locked.length < IV + TAG + BLOCK) throw new E2EError("invalid");
    const k = await subtle.importKey("raw", raw, "AES-GCM", false, ["decrypt"]);
    const padded = new Uint8Array(
      await subtle.decrypt({ name: "AES-GCM", iv: locked.subarray(0, IV), additionalData: AAD }, k, locked.subarray(IV)),
    );
    const n = new DataView(padded.buffer).getUint32(0);
    if (n > padded.length - 4) throw new E2EError("invalid");
    return padded.slice(4, 4 + n);
  } catch {
    throw new E2EError("invalid");
  }
}
