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
      { ...DEFAULT_AVATAR, body: "giant" },
      { ...DEFAULT_AVATAR, bottom: "kilt" },
      { ...DEFAULT_AVATAR, bottomColor: 12 },
      { ...DEFAULT_AVATAR, shoes: undefined },
      { ...DEFAULT_AVATAR, shoesColor: -1 },
      { ...DEFAULT_AVATAR, highlight: -2 },
      { ...DEFAULT_AVATAR, highlight: 12 },
      { ...DEFAULT_AVATAR, highlight: "none" },
    ]) {
      expect(parseAvatar(bad)).toBeNull();
    }
  });

  it("upgrades a version 2 recipe with a default body and clothes", () => {
    const v2: Record<string, unknown> = { ...DEFAULT_AVATAR, v: 2 };
    for (const k of ["body", "bottom", "bottomColor", "shoes", "shoesColor", "highlight"]) delete v2[k];
    expect(parseAvatar(v2)).toEqual({ ...DEFAULT_AVATAR, body: "regular", bottom: "jeans", shoes: "sneakers", highlight: -1 });
    expect(parseAvatar({ ...v2, hair: "mohawk" })).toBeNull();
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
