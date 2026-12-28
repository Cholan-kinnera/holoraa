// Keeps this browser's picture of each group (ADR 0016): follows the signed
// member lists, opens the name and picture, and encrypts to the people who are
// both on the list and active. The server is never believed about who belongs.

import {
  getGroupAction,
  getGroupRostersAction,
  publishGroupRosterAction,
  setGroupCardAction,
} from "@/app/app/messages/groupActions";
import type { Group } from "@/lib/messaging/groups";

import { toB64u } from "./bytes";
import { conversationDevices, device, peerKeysOf } from "./client";
import { decryptMessage, encryptMessage, sameKey, sealedTo, type PublicDevice } from "./envelope";
import {
  followRosters,
  groupRecipients,
  mayJump,
  openCard,
  parseRoster,
  roleIn,
  signCard,
  signRoster,
  type Roster,
  type SignedRoster,
  type Trust,
} from "./group";
import { bindPeer, getGroupState, getPin, pinOnce, setGroupState, setPin, signerTrust, type DeviceRecord } from "./keystore";
import { safetyNumber } from "./safety";

export interface GroupView {
  /** Empty until this phone has opened a card. */
  name: string;
  /** Base64 of a small JPEG, or empty. */
  picture: string;
  /** An admin whose new key must be checked before newer member lists count. */
  check?: string;
  /** Members with a device this phone hasn't accepted. They miss what is sent. */
  waiting: string[];
  /** On the newest signed list this phone follows, and on any list it has followed. */
  listed?: string[];
  ever?: string[];
  /** The member list couldn't be checked. */
  failed?: boolean;
}

interface Synced {
  view: GroupView;
  roster: Roster;
  trusted: SignedRoster;
  devices: PublicDevice[];
  recipients: PublicDevice[];
  group: Group;
  at: number;
}

const FRESH_MS = 30_000;
const PAGE = 100;
const views = new Map<string, GroupView>();
let snapshot: ReadonlyMap<string, GroupView> = new Map();
const listeners = new Set<() => void>();
const cache = new Map<string, Synced>();
// One sync per group at a time, so two can't store over each other.
const queues = new Map<string, Promise<unknown>>();

export function subscribeGroups(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}
export const groupViews = () => snapshot;

function show(id: string, view: GroupView) {
  if (JSON.stringify(views.get(id)) === JSON.stringify(view)) return;
  views.set(id, view);
  snapshot = new Map(views);
  listeners.forEach((l) => l());
}

export function forgetGroups(): void {
  views.clear();
  cache.clear();
  snapshot = new Map();
}

/** Something changed on the server: the next use reads it again. */
export const staleGroup = (id: string) => void cache.delete(id);

function inTurn<T>(id: string, work: () => Promise<T>): Promise<T> {
  const next = (queues.get(id) ?? Promise.resolve()).catch(() => {}).then(work);
  queues.set(id, next);
  return next;
}

async function fetchGroup(id: string): Promise<Group> {
  const res = await getGroupAction(id);
  if (!res.ok) throw new Error(res.message);
  return res.group;
}

async function fetchRosters(id: string, after: number): Promise<SignedRoster[]> {
  const all: SignedRoster[] = [];
  for (;;) {
    const res = await getGroupRostersAction(id, after);
    if (!res.ok) throw new Error(res.message);
    all.push(...res.rosters);
    const last = res.rosters.length === PAGE ? parseRoster(res.rosters.at(-1)!.body, id) : null;
    if (!last || last.n <= after) return all;
    after = last.n;
  }
}

async function pinsFor(me: string, userIds: string[]): Promise<Map<string, string[]>> {
  const pins = new Map<string, string[]>();
  await Promise.all(
    userIds.map(async (id) => {
      const pin = id === me ? null : await getPin(me, id);
      if (pin) pins.set(id, pin);
    }),
  );
  return pins;
}

function trustFor(rec: DeviceRecord, devices: PublicDevice[]): Trust {
  const mine = [toB64u(rec.identityPub), ...peerKeysOf(devices, rec.userId)];
  return async (userId, key) =>
    userId === rec.userId ? (mine.some((k) => sameKey(k, key)) ? "yes" : "unknown") : signerTrust(rec.userId, userId, key);
}

const myDevice = (rec: DeviceRecord): PublicDevice => ({
  id: rec.deviceId,
  userId: rec.userId,
  identityKey: toB64u(rec.identityPub),
  encKey: toB64u(rec.encKeys[0]!.pub),
  encKeyId: rec.encKeys[0]!.id,
  encKeySig: toB64u(rec.encKeys[0]!.sig),
});

async function sealCard(rec: DeviceRecord, id: string, signed: string, to: PublicDevice[], replaces: string | null) {
  const clientId = crypto.randomUUID();
  const content = await encryptMessage({ text: signed, conversationId: id, messageId: clientId, me: rec, recipients: to });
  return setGroupCardAction(id, { clientId, replaces, content });
}

/** Card envelopes already sealed again by this tab, so a refusal isn't retried forever. */
const resealed = new Set<string>();

async function load(group: Group): Promise<Synced> {
  const id = group.id;
  const rec = await device();
  const me = rec.userId;
  if (!(await bindPeer(me, id, "group"))) throw new Error("This chat isn't a group.");
  const devices = await conversationDevices(id, true);
  const active = new Set(group.people.filter((p) => p.state === "active").map((p) => p.id));
  // First contact with a member: their keys are pinned, as in a direct chat.
  await Promise.all(
    [...active].map(async (userId) => {
      const keys = peerKeysOf(devices, userId);
      if (userId !== me && keys.length > 0) await pinOnce(me, userId, keys);
    }),
  );
  const trust = trustFor(rec, devices);
  const state = await getGroupState(me, id);
  const known = state.roster && parseRoster(state.roster.body, id);
  const ever = new Set(state.ever);
  const followed = await followRosters(id, state.roster, await fetchRosters(id, known?.n ?? 0), trust, (r) =>
    r.members.forEach((m) => ever.add(m[0])),
  );
  const trusted = followed.trusted;
  const roster = trusted && parseRoster(trusted.body, id);
  if (!trusted || !roster) {
    show(id, { name: "", picture: "", check: followed.check, waiting: [], failed: true });
    throw new Error("This group's member list can't be verified yet.");
  }
  // A list is proven by following one already stored; storing it proves nothing.
  state.verified = !!state.roster && (trusted.body !== state.roster.body || state.verified === true);
  roster.members.forEach((m) => ever.add(m[0]));
  state.roster = trusted;
  state.ever = [...ever];

  const pins = await pinsFor(me, roster.members.map((m) => m[0]));
  const listed = groupRecipients(roster, devices.filter((d) => active.has(d.userId)), me, pins);
  const recipients = listed.recipients.some((d) => d.id === rec.deviceId) ? listed.recipients : [...listed.recipients, myDevice(rec)];

  // My old key signed the newest list: sign the same people again, or newer members can't follow it.
  // Never for a list taken on first sight: that one is only the server's word.
  const admin = roleIn(roster, me) === "admin";
  const newest = !followed.check && group.rosterN === roster.n;
  if (state.verified && admin && newest && roster.by === me && (await trust(me, trusted.identityKey)) !== "yes") {
    await publishGroupRosterAction(id, await signRoster(rec, id, me, roster.members, trusted));
  }

  let opened = false;
  if (group.card) {
    try {
      const sealed = await decryptMessage(group.card.content, id, group.card.clientId, rec);
      const card = await openCard(sealed.text, id, roster, trust);
      if (card && card.n >= (state.card?.n ?? 0)) {
        state.card = { ...card, signed: sealed.text };
        opened = true;
      }
    } catch {
      // Not sealed to this device: the stored one, if any, still shows.
    }
  }
  await setGroupState(me, id, state);

  // Seal the card again for a device that lacks it. Only one this phone could
  // open, so an old stored card never replaces a newer one.
  if (state.card && (opened || !group.card)) {
    const has = new Set(group.card ? sealedTo(group.card.content) : []);
    const key = `${group.card?.clientId ?? ""}:${recipients.map((d) => d.id).join()}`;
    // Never one that leaves a current holder out, or two phones would take turns.
    const keeps = devices.every(
      (d) => !has.has(d.id) || !active.has(d.userId) || !roleIn(roster, d.userId) || recipients.some((r) => r.id === d.id),
    );
    if ((!group.card || recipients.some((d) => !has.has(d.id))) && keeps && !resealed.has(key)) {
      resealed.add(key);
      await sealCard(rec, id, state.card.signed, recipients, group.card?.clientId ?? null).catch(() => {});
    }
  }

  const view = {
    name: state.card?.name ?? "",
    picture: state.card?.picture ?? "",
    check: followed.check,
    waiting: listed.waiting,
    listed: roster.members.map((m) => m[0]),
    ever: state.ever,
  };
  show(id, view);
  const synced = { view, roster, trusted, devices, recipients, group, at: Date.now() };
  cache.set(id, synced);
  return synced;
}

/** Brings this browser up to date with a group the caller is in. */
export const syncGroup = (group: Group) => inTurn(group.id, () => checked(group));

async function checked(group: Group): Promise<Synced> {
  try {
    return await load(group);
  } catch (err) {
    // Say so, with what was verified before, rather than showing nothing wrong.
    if (!views.has(group.id)) {
      const state = await getGroupState((await device()).userId, group.id).catch(() => null);
      show(group.id, { name: state?.card?.name ?? "", picture: state?.card?.picture ?? "", waiting: [], ever: state?.ever, failed: true });
    }
    throw err;
  }
}

const current = (id: string) =>
  inTurn(id, async () => {
    const hit = cache.get(id);
    return hit && Date.now() - hit.at < FRESH_MS ? hit : checked(await fetchGroup(id));
  });

export async function encryptForGroup(id: string, clientMessageId: string, text: string): Promise<string> {
  const { recipients } = await current(id);
  return encryptMessage({ text, conversationId: id, messageId: clientMessageId, me: await device(), recipients });
}

/** Signs and publishes the next member list. `change` gets the people on the newest trusted one. */
export async function changeGroup(id: string, change: (members: Roster["members"]) => Roster["members"]) {
  for (let attempt = 0; ; attempt++) {
    staleGroup(id);
    const { roster, trusted, group } = await current(id);
    const rec = await device();
    const there = new Set(group.people.map((p) => p.id));
    let members = roster.members.filter((m) => there.has(m[0]));
    let prev = trusted;
    if (members.length < roster.members.length) {
      const pruned = await signRoster(rec, id, rec.userId, members, prev);
      const dropped = await publishGroupRosterAction(id, pruned);
      if (!dropped.ok) {
        if (dropped.stale && attempt === 0) continue;
        return dropped;
      }
      prev = pruned;
    }
    members = change(members);
    const res = await publishGroupRosterAction(id, await signRoster(rec, id, rec.userId, members, prev));
    staleGroup(id);
    if (res.ok || !res.stale || attempt > 0) return res;
  }
}

/** Sets the name and picture. Only an admin's signature counts for the others. */
export async function setGroupLook(id: string, name: string, picture: string) {
  staleGroup(id);
  const { recipients, group } = await current(id);
  const rec = await device();
  const state = await getGroupState(rec.userId, id);
  // Time-based, so a new phone that never saw the old card still counts higher.
  const card = { n: Math.max((state.card?.n ?? 0) + 1, Date.now()), name, picture };
  const signed = await signCard(rec, id, rec.userId, card);
  const res = await sealCard(rec, id, signed, recipients, group.card?.clientId ?? null);
  staleGroup(id);
  if (res.ok) {
    await setGroupState(rec.userId, id, { ...state, card: { ...card, signed } });
    show(id, { ...views.get(id)!, name, picture });
  }
  return res;
}

/** A new group with me as its admin. Returns its ID. */
export async function createGroup(userIds: string[], name: string, picture: string) {
  const rec = await device();
  const id = crypto.randomUUID();
  const members: Roster["members"] = [[rec.userId, "admin"], ...userIds.map((u): [string, "member"] => [u, "member"])];
  const signed = await signRoster(rec, id, rec.userId, members);
  // Stored before publishing: the server's event can start a sync at once.
  await setGroupState(rec.userId, id, { roster: signed, card: null, verified: true });
  const res = await publishGroupRosterAction(id, signed);
  if (!res.ok) return res;
  // The group exists from here; a name that didn't save can be set again inside it.
  if (name || picture) await setGroupLook(id, name, picture).catch(() => {});
  return { ok: true as const, id };
}

/** The safety number shared with one member, and whether their devices changed. */
export async function memberKeys(id: string, userId: string) {
  const rec = await device();
  const devices = await conversationDevices(id, true);
  const theirs = peerKeysOf(devices, userId);
  const pinned = theirs.length > 0 ? await pinOnce(rec.userId, userId, theirs) : await getPin(rec.userId, userId);
  return {
    safetyNumber: await safetyNumber(peerKeysOf(devices, rec.userId), theirs),
    theirKeys: theirs,
    changed: pinned !== null && !theirs.every((k) => pinned.some((p) => sameKey(p, k))),
  };
}

/**
 * Accepts the keys just compared. If member lists were stuck on this person, it
 * starts again from the newest list (ADR 0016).
 */
export async function acceptMemberKeys(group: Group, userId: string, theirKeys: string[]): Promise<void> {
  const rec = await device();
  if (theirKeys.length > 0) await setPin(rec.userId, userId, theirKeys);
  if (views.get(group.id)?.check === userId) return restartGroup(group);
  staleGroup(group.id);
  await syncGroup(group);
}

/**
 * Moves a stuck phone to the newest member list, if that list can be tied to the
 * last one it verified (see mayJump). Otherwise it stays where it is.
 */
export async function restartGroup(group: Group): Promise<void> {
  await inTurn(group.id, async () => {
    const rec = await device();
    const state = await getGroupState(rec.userId, group.id);
    if (!state.roster) return;
    const known = parseRoster(state.roster.body, group.id);
    const newest = (await fetchRosters(group.id, known?.n ?? 0)).at(-1);
    const trust = trustFor(rec, await conversationDevices(group.id, true));
    if (newest && (await mayJump(group.id, state.roster, newest, trust))) {
      await setGroupState(rec.userId, group.id, { ...state, roster: newest, verified: true });
    }
  });
  staleGroup(group.id);
  await syncGroup(group);
}
