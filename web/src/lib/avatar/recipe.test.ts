import { describe, expect, it } from "vitest";

import { DEFAULT_AVATAR, parseAvatar, randomAvatar } from "./recipe";

describe("avatar recipe", () => {
  it("keeps only recipes made of the listed choices", () => {
    expect(parseAvatar(DEFAULT_AVATAR)).toEqual(DEFAULT_AVATAR);
    expect(parseAvatar(JSON.parse(JSON.stringify(DEFAULT_AVATAR)))).toEqual(DEFAULT_AVATAR);
    for (const bad of [
      null,
      [],
      "avatar",
      { ...DEFAULT_AVATAR, v: 1 },
      { ...DEFAULT_AVATAR, skin: 99 },
      { ...DEFAULT_AVATAR, skin: 1.5 },
      { ...DEFAULT_AVATAR, skin: -1 },
      { ...DEFAULT_AVATAR, hair: "mohawk" },
      { ...DEFAULT_AVATAR, eyes: "<script>" },
      { ...DEFAULT_AVATAR, bg: undefined },
    ]) {
      expect(parseAvatar(bad)).toBeNull();
    }
  });

  it("drops anything extra in a saved recipe", () => {
    expect(parseAvatar({ ...DEFAULT_AVATAR, extra: "x" })).toEqual(DEFAULT_AVATAR);
  });

  it("only shuffles into valid, sensible avatars", () => {
    for (let i = 0; i < 300; i++) {
      const r = randomAvatar();
      expect(parseAvatar(r)).toEqual(r);
      if (r.hair === "hijab") expect(r.facialHair).toBe("none");
      if (r.hair === "hijab" || r.hair === "turban") expect(r.hat).toBe("none");
    }
  });
});
