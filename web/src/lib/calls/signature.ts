// The signed SDP of a voice call. The server relays it unread; the signature ties
// all of it to the sender's device identity key, so a server that changed any part
// of it (to listen in) is caught.

import { fromB64u, toB64u, utf8 } from "@/lib/e2e/bytes";

export type SdpRole = "offer" | "answer";

/** What a description is for. Taken from this side's own state, never from the relayed message. */
export interface CallContext {
  conversationId: string;
  callId: string;
  /** User IDs of the signer and of who it is meant for. */
  from: string;
  to: string;
  /** For an answer: the offer it answers. */
  offer?: string;
}

/** The contract's limit on `data`. */
const MAX_DATA = 24_000;

function signedBytes({ conversationId, callId, from, to, offer = "" }: CallContext, role: SdpRole, sdp: string) {
  if (!/^a=fingerprint:/m.test(sdp)) throw new Error("no fingerprint");
  // The whole SDP: picking out lines would rely on parsing it as the browser does.
  return utf8(JSON.stringify(["holoraa/call/v2", conversationId, callId, role, from, to, offer, sdp]));
}

export async function sealDescription(
  me: { identityPriv: CryptoKey; identityPub: Uint8Array },
  context: CallContext,
  role: SdpRole,
  sdp: string,
): Promise<string> {
  const sig = await crypto.subtle.sign({ name: "Ed25519" }, me.identityPriv, signedBytes(context, role, sdp));
  const data = JSON.stringify({ sdp, identityKey: toB64u(me.identityPub), sig: toB64u(new Uint8Array(sig)) });
  if (data.length > MAX_DATA) throw new Error("description too large");
  return data;
}

/** The SDP, only if it is signed by a key `trusts` accepts. Throws otherwise. */
export async function openDescription(
  data: string,
  context: CallContext,
  role: SdpRole,
  trusts: (identityKey: string) => Promise<boolean>,
): Promise<string> {
  if (data.length > MAX_DATA) throw new Error("description too large");
  const { sdp, identityKey, sig } = JSON.parse(data) as Record<string, unknown>;
  if (typeof sdp !== "string" || typeof identityKey !== "string" || typeof sig !== "string") {
    throw new Error("malformed description");
  }
  const key = await crypto.subtle.importKey("raw", fromB64u(identityKey), { name: "Ed25519" }, false, ["verify"]);
  const ok = await crypto.subtle.verify({ name: "Ed25519" }, key, fromB64u(sig), signedBytes(context, role, sdp));
  if (!ok || !(await trusts(identityKey))) throw new Error("not verified");
  return sdp;
}
