// The phone's side of groups (ADR 0016): signed member lists, whom to encrypt
// to, and the signed name and picture. Nothing here believes the server.

import { fromB64u, toB64u, utf8 } from "./bytes";
import { sameKey, type LocalDevice, type PublicDevice } from "./envelope";

export type Role = "admin" | "member";

export interface SignedRoster {
  body: string;
  signature: string;
  identityKey: string;
}

export interface Roster {
  v: 1;
  group: string;
  /** Goes up by one with every list. */
  n: number;
  /** Hash of the list before it. Empty for the first. */
  prev: string;
  /** Who signed it. */
  by: string;
  members: [userId: string, role: Role][];
}

const ROSTER = "holoraa/group/v1/roster/";
const CARD = "holoraa/group/v1/card/";
export const MAX_GROUP_PEOPLE = 12;
export const MAX_GROUP_NAME = 60;
/** Base64 characters of a small JPEG. It is sealed with the name, so it must stay small. */
export const MAX_GROUP_PICTURE = 16_000;

type Signer = Pick<LocalDevice, "identityPriv" | "identityPub">;

async function sign(me: Signer, context: string, body: string): Promise<SignedRoster> {
  const sig = await crypto.subtle.sign({ name: "Ed25519" }, me.identityPriv, utf8(context + body));
  return { body, signature: toB64u(new Uint8Array(sig)), identityKey: toB64u(me.identityPub) };
}

async function signedBy(s: SignedRoster, context: string): Promise<boolean> {
  try {
    const key = await crypto.subtle.importKey("raw", fromB64u(s.identityKey), { name: "Ed25519" }, false, ["verify"]);
    return await crypto.subtle.verify({ name: "Ed25519" }, key, fromB64u(s.signature), utf8(context + s.body));
  } catch {
    return false;
  }
}

export async function rosterHash(body: string): Promise<string> {
  return toB64u(new Uint8Array(await crypto.subtle.digest("SHA-256", utf8(body))));
}

/** The next list after `prev`, or the first one, signed by this device. */
export async function signRoster(
  me: Signer,
  group: string,
  by: string,
  members: Roster["members"],
  prev?: { body: string },
): Promise<SignedRoster> {
  const roster: Roster = {
    v: 1,
    group,
    n: prev ? (JSON.parse(prev.body) as Roster).n + 1 : 1,
    prev: prev ? await rosterHash(prev.body) : "",
    by,
    members,
  };
  return sign(me, ROSTER, JSON.stringify(roster));
}

/** The list a body holds, or null when it isn't a well-formed one for this group. */
export function parseRoster(body: string, group: string): Roster | null {
  try {
    const r = JSON.parse(body) as Partial<Roster> | null;
    if (!r || r.v !== 1 || r.group !== group || !Number.isSafeInteger(r.n) || r.n! < 1) return null;
    if (typeof r.prev !== "string" || typeof r.by !== "string" || !Array.isArray(r.members)) return null;
    if (r.members.length < 1 || r.members.length > MAX_GROUP_PEOPLE) return null;
    const ids = new Set<string>();
    for (const m of r.members as unknown[]) {
      if (!Array.isArray(m) || typeof m[0] !== "string" || (m[1] !== "admin" && m[1] !== "member")) return null;
      ids.add(m[0]);
    }
    return ids.size === r.members.length ? (r as Roster) : null;
  } catch {
    return null;
  }
}

export const roleIn = (roster: Roster, userId: string): Role | undefined => roster.members.find((m) => m[0] === userId)?.[1];

/** Whether an identity key is that person's: "unknown" when this phone has never met them. */
export type Trust = (userId: string, identityKey: string) => Promise<"yes" | "no" | "unknown">;

export interface Followed {
  /** The newest list this phone believes, as signed. Null: none. */
  trusted: SignedRoster | null;
  /** An admin whose key must be checked before the newer lists count. */
  check?: string;
}

/**
 * Follows the server's lists from the one this phone knows. A list counts only
 * if it comes right after the last, and an admin in the last signed it with a
 * key known to be theirs. Anything else stops here, at the older list: that can
 * leave someone out, never let someone in. With no known list, the newest one
 * offered is trusted once, unless its signer's key is known to be wrong.
 */
export async function followRosters(
  group: string,
  known: SignedRoster | null,
  offered: SignedRoster[],
  trust: Trust,
  /** Told each list that passed every check. */
  accepted: (roster: Roster) => void = () => {},
): Promise<Followed> {
  if (!known) {
    const newest = offered.at(-1);
    const roster = newest && parseRoster(newest.body, group);
    if (!newest || !roster || !roleIn(roster, roster.by) || !(await signedBy(newest, ROSTER))) return { trusted: null };
    // The first list names its own signer an admin; a later one may have been
    // signed by an admin who made themselves a member.
    if (roster.n === 1 && roleIn(roster, roster.by) !== "admin") return { trusted: null };
    if ((await trust(roster.by, newest.identityKey)) === "no") return { trusted: null, check: roster.by };
    accepted(roster);
    return { trusted: newest };
  }
  let trusted = known;
  let last = parseRoster(known.body, group);
  if (!last) return { trusted: null };
  for (const next of offered) {
    const roster = parseRoster(next.body, group);
    if (roster && roster.n <= last.n) continue; // already known
    if (!roster || roster.n !== last.n + 1 || roster.prev !== (await rosterHash(trusted.body))) return { trusted };
    if (roleIn(last, roster.by) !== "admin" || !(await signedBy(next, ROSTER))) return { trusted };
    if ((await trust(roster.by, next.identityKey)) !== "yes") return { trusted, check: roster.by };
    trusted = next;
    last = roster;
    accepted(roster);
  }
  return { trusted };
}

/**
 * Whether a stuck phone may jump from `known` straight to `next`, after the user
 * checked a safety number: it must be newer, and signed with a key already
 * accepted by someone who was an admin in the last list this phone verified.
 * Anything less would let the server choose the members.
 */
export async function mayJump(group: string, known: SignedRoster, next: SignedRoster, trust: Trust): Promise<boolean> {
  const from = parseRoster(known.body, group);
  const to = parseRoster(next.body, group);
  if (!from || !to || to.n <= from.n || roleIn(from, to.by) !== "admin" || !(await signedBy(next, ROSTER))) return false;
  return (await trust(to.by, next.identityKey)) === "yes";
}

/**
 * The devices a group message is sealed to: people on the signed list, and of
 * each only devices whose key is pinned for them. `waiting` are people with a
 * device this phone hasn't accepted yet. The rest still get the message.
 */
export function groupRecipients(
  roster: Roster,
  devices: PublicDevice[],
  me: string,
  pins: ReadonlyMap<string, string[]>,
): { recipients: PublicDevice[]; waiting: string[] } {
  const waiting = new Set<string>();
  const recipients = devices.filter((d) => {
    if (!roleIn(roster, d.userId)) return false;
    if (d.userId === me || pins.get(d.userId)?.some((k) => sameKey(k, d.identityKey))) return true;
    waiting.add(d.userId);
    return false;
  });
  return { recipients, waiting: [...waiting] };
}

/** A group's name and picture. */
export interface Card {
  /** Goes up with every change, so an old card can't come back. */
  n: number;
  name: string;
  /** Base64 of a small JPEG, or empty. */
  picture: string;
}

/** What goes into the encrypted card: the card and an admin's signature on it. */
export async function signCard(me: Signer, group: string, by: string, card: Card): Promise<string> {
  return JSON.stringify(await sign(me, CARD, JSON.stringify({ group, by, n: card.n, name: card.name, picture: card.picture })));
}

/** The card, if an admin on the signed list signed it with a key known to be theirs. */
export async function openCard(text: string, group: string, roster: Roster, trust: Trust): Promise<Card | null> {
  try {
    const s = JSON.parse(text) as SignedRoster;
    const c = JSON.parse(s.body) as Partial<Card> & { group?: unknown; by?: unknown };
    if (c.group !== group || typeof c.by !== "string" || roleIn(roster, c.by) !== "admin") return null;
    // Counters are time-based; one far ahead would shut out every later card.
    if (!Number.isSafeInteger(c.n) || c.n! > Date.now() + 86_400_000 || typeof c.name !== "string" || typeof c.picture !== "string") return null;
    if (c.name.length > MAX_GROUP_NAME || c.picture.length > MAX_GROUP_PICTURE || !/^[A-Za-z0-9+/=]*$/.test(c.picture)) return null;
    if (!(await signedBy(s, CARD)) || (await trust(c.by, s.identityKey)) !== "yes") return null;
    return { n: c.n!, name: c.name, picture: c.picture };
  } catch {
    return null;
  }
}
