import { describe, expect, it } from "vitest";

import type { FollowPerson } from "@/lib/auth/flows";

import { filterPeople, parseTab } from "./people";

const person = (username: string, displayName: string | null, youFollow: boolean, followsYou: boolean): FollowPerson => ({
  id: username,
  username,
  displayName,
  avatarUrl: null,
  youFollow,
  followsYou,
});

describe("filterPeople", () => {
  const people = [person("zed", "Amy", true, true), person("bob", null, false, true), person("cat", "Cat Lee", true, false)];
  const names = (...args: Parameters<typeof filterPeople>) => filterPeople(...args).map((p) => p.username);

  it("splits people into tabs, ordered by name", () => {
    expect(names(people, "circle")).toEqual(["zed"]);
    expect(names(people, "followers")).toEqual(["zed", "bob"]);
    expect(names(people, "following")).toEqual(["zed", "cat"]);
  });

  it("searches name and username, ignoring case and a leading @", () => {
    expect(names(people, "following", " LEE ")).toEqual(["cat"]);
    expect(names(people, "followers", "@ze")).toEqual(["zed"]);
    expect(names(people, "circle", "nobody")).toEqual([]);
  });

  it("falls back to the Circle tab", () => {
    expect(parseTab("followers")).toBe("followers");
    expect(parseTab("x")).toBe("circle");
    expect(parseTab(null)).toBe("circle");
  });
});
