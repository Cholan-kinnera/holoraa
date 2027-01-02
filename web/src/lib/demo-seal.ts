import { decryptMessage, encryptMessage, generateDevice, type LocalDevice, type PublicDevice } from "./e2e/envelope";
import { toB64u } from "./e2e/bytes";

/**
 * The landing page's "sealed" step: the app's real encryption, run between two
 * throwaway devices that live only in memory. Nothing is stored or sent.
 */
export interface SealedDemo {
  /** The envelope exactly as a server would receive it. */
  envelope: string;
  /** What the second device read back out of it. */
  opened: string;
  /** Time spent encrypting, in milliseconds. */
  sealMs: number;
}

const CHAT = "landing-demo";

async function device(id: string): Promise<LocalDevice> {
  return { deviceId: id, ...(await generateDevice()) };
}

const publicHalf = (d: LocalDevice): PublicDevice => {
  const key = d.encKeys[0]!;
  return { id: d.deviceId, userId: d.deviceId, identityKey: toB64u(d.identityPub), encKey: toB64u(key.pub), encKeyId: key.id, encKeySig: toB64u(key.sig) };
};

let pair: Promise<[LocalDevice, LocalDevice]> | null = null;

/** Rejects when the browser has no Ed25519 or X25519; the caller shows an example instead. */
export async function sealDemo(text: string): Promise<SealedDemo> {
  pair ??= Promise.all([device("demo-you"), device("demo-meera")]);
  const [me, them] = await pair;
  const messageId = crypto.randomUUID();
  const start = performance.now();
  const envelope = await encryptMessage({ text, conversationId: CHAT, messageId, me, recipients: [publicHalf(them)] });
  const sealMs = performance.now() - start;
  const { text: opened } = await decryptMessage(envelope, CHAT, messageId, them);
  return { envelope, opened, sealMs };
}
