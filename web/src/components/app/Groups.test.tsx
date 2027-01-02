import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

import { groupLine } from "@/app/app/c/[conversationId]/ConversationView";
import type { Group, GroupPerson } from "@/lib/messaging/groups";
import { groupConversation } from "@/lib/messaging/groups";

import { ChatAvatar, GROUP_HUES, GroupHello, groupHue } from "./Groups";

const person = (id: string, name: string): GroupPerson => ({
  id,
  username: name.toLowerCase(),
  displayName: name,
  avatarUrl: null,
  role: "member",
  state: "active",
  readSequence: 0,
  readBaseline: 0,
});

const group = (people: GroupPerson[]) =>
  ({ id: "9f1c2d3e-0000-4000-8000-000000000001", people, state: "active", role: "admin" }) as unknown as Group;

describe("group looks", () => {
  it("gives each group a steady colour", () => {
    expect(groupHue("abc")).toBe(groupHue("abc"));
    const ids = Array.from({ length: 50 }, (_, i) => `group-${i}`);
    for (const id of ids) expect(GROUP_HUES).toContain(groupHue(id));
    expect(new Set(ids.map(groupHue)).size).toBeGreaterThan(3);
  });

  it("says how many are in and how many hang out", () => {
    expect(groupLine(3, 0)).toBe("3 people");
    expect(groupLine(1, 0)).toBe("1 person");
    expect(groupLine(4, 2)).toBe("4 people, 2 in the hangout");
  });

  it("shows up to three faces until the group has a picture", () => {
    const g = group([person("me", "Me"), person("a", "Ada"), person("b", "Bo"), person("c", "Cy"), person("d", "Di")]);
    const html = renderToStaticMarkup(<ChatAvatar chat={groupConversation(g, "me")} me="me" alt="Group" size="lg" />);
    expect(html).toContain("faces--n3");
    expect(html.match(/avatar-container/g)).toHaveLength(3);
  });

  it("names who is here, you first, and offers a wave", () => {
    const g = group([person("a", "Reshu"), person("me", "Me"), person("b", "<b>Dolly</b>")]);
    const onWave = vi.fn();
    const html = renderToStaticMarkup(<GroupHello chat={{ ...groupConversation(g, "me"), group: g }} me="me" onWave={onWave} />);
    expect(html).toContain("You, Reshu and &lt;b&gt;Dolly&lt;/b&gt; are here");
    expect(html).toContain("Wave");
    expect(html).not.toContain("Start a hangout");
  });
});
