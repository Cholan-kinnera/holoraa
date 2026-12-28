import { beforeAll, describe, expect, it } from "vitest";

import { toB64u } from "./bytes";
import { encryptMessage, generateDevice, type LocalDevice, type PublicDevice } from "./envelope";
import { followRosters, groupRecipients, openCard, parseRoster, signCard, signRoster, type Roster, type SignedRoster, type Trust } from "./group";

const G = "11111111-1111-4111-8111-111111111111";
const people: Record<string, LocalDevice> = {};
beforeAll(async () => {
  for (const name of ["ana", "bo", "eve"]) people[name] = { deviceId: name, ...(await generateDevice()) };
});
const keyOf = (name: string) => toB64u(people[name]!.identityPub);
const trust: Trust = async (user, key) => (people[user] ? (keyOf(user) === key ? "yes" : "no") : "unknown");
const chain = async (...steps: [by: string, members: Roster["members"]][]) => {
  const out: SignedRoster[] = [];
  for (const [by, members] of steps) out.push(await signRoster(people[by]!, G, by, members, out.at(-1)));
  return out;
};
const names = (r: SignedRoster | null) => r && parseRoster(r.body, G)!.members.map((m) => m[0]).join(" ");

describe("followRosters", () => {
  it("follows changes signed by an admin of the list before", async () => {
    const [one, two, three] = await chain(
      ["ana", [["ana", "admin"]]],
      ["ana", [["ana", "admin"], ["bo", "admin"]]],
      ["bo", [["bo", "admin"]]],
    );
    expect(names((await followRosters(G, one!, [two!, three!], trust)).trusted)).toBe("bo");
    expect(names((await followRosters(G, null, [one!, two!], trust)).trusted)).toBe("ana bo");
  });

  it("never lets the server add someone", async () => {
    const [one] = await chain(["ana", [["ana", "admin"], ["bo", "member"]]]);
    const withEve: Roster["members"] = [["ana", "admin"], ["bo", "member"], ["eve", "member"]];
    const attacks = [
      await signRoster(people.eve!, G, "eve", withEve, one), // signed by an outsider
      await signRoster(people.bo!, G, "bo", withEve, one), // by a member who is no admin
      await signRoster(people.eve!, G, "ana", withEve, one), // under Ana's name with another key
      await signRoster(people.ana!, G, "ana", withEve), // Ana's own, but not the next one
      { ...(await signRoster(people.ana!, G, "ana", [["ana", "admin"]], one)), body: one!.body.replace("bo", "eve") },
    ];
    for (const a of attacks) expect(names((await followRosters(G, one!, [a], trust)).trusted)).toBe("ana bo");
    expect(await followRosters(G, one!, [attacks[2]!], trust)).toMatchObject({ check: "ana" });
    expect((await followRosters("other", null, [one!], trust)).trusted).toBeNull();
  });

  it("does not go back, and does not start from a key known to be wrong", async () => {
    const [one, two] = await chain(["ana", [["ana", "admin"], ["bo", "member"]]], ["ana", [["ana", "admin"]]]);
    expect(names((await followRosters(G, two!, [one!], trust)).trusted)).toBe("ana");
    const fake = await signRoster(people.eve!, G, "ana", [["ana", "admin"]]);
    expect(await followRosters(G, null, [fake], trust)).toEqual({ trusted: null, check: "ana" });
  });
});

const device = (userId: string, name: string): PublicDevice => ({
  id: `${userId}-${name}`, userId, identityKey: keyOf(name), encKey: toB64u(people[name]!.encKeys[0]!.pub), encKeyId: 1, encKeySig: "",
});

describe("groupRecipients", () => {
  it("takes only people on the list, and of each only accepted devices", () => {
    const roster: Roster = { v: 1, group: G, n: 1, prev: "", by: "ana", members: [["ana", "admin"], ["bo", "member"]] };
    const devices = [device("ana", "ana"), device("bo", "bo"), device("bo", "eve"), device("eve", "eve")];
    const { recipients, waiting } = groupRecipients(roster, devices, "ana", new Map([["bo", [keyOf("bo")]], ["eve", [keyOf("eve")]]]));
    expect(recipients.map((d) => d.id)).toEqual(["ana-ana", "bo-bo"]);
    expect(waiting).toEqual(["bo"]);
  });

  it("fits a full group's longest message and reaction in the server's limits", async () => {
    const uuid = (i: number) => `11111111-1111-4111-8111-${String(i).padStart(12, "0")}`;
    const recipients = Array.from({ length: 120 }, (_, i) => ({ ...device("bo", "bo"), id: uuid(i), encKeyId: 999 }));
    const seal = (text: string) => encryptMessage({ text, conversationId: G, messageId: uuid(1), me: { ...people.ana!, deviceId: uuid(0) }, recipients });
    // 4000 characters of three bytes, with a reply, a file and a card's worth of extra.
    expect((await seal("अ".repeat(4000) + "x".repeat(4000))).length).toBeLessThanOrEqual(65_536);
    expect((await seal("👩‍👩‍👧‍👦")).length).toBeLessThanOrEqual(32_768);
  });
});

describe("cards", () => {
  const roster: Roster = { v: 1, group: G, n: 1, prev: "", by: "ana", members: [["ana", "admin"], ["bo", "member"]] };
  const card = { n: 2, name: "Sunday football", picture: "" };

  it("believes an admin and nobody else", async () => {
    const good = await signCard(people.ana!, G, "ana", card);
    expect(await openCard(good, G, roster, trust)).toEqual(card);
    expect(await openCard(good.replace("Sunday", "Monday"), G, roster, trust)).toBeNull();
    expect(await openCard(good, "other", roster, trust)).toBeNull();
    expect(await openCard(await signCard(people.bo!, G, "bo", card), G, roster, trust)).toBeNull();
    expect(await openCard(await signCard(people.eve!, G, "ana", card), G, roster, trust)).toBeNull();
    expect(await openCard("not json", G, roster, trust)).toBeNull();
  });
});
