import { describe, expect, it } from "vitest";

import { DEFAULT_AVATAR, DEFAULT_BEING, parseAvatar, parseStudio, randomAvatar, randomBeing } from "./recipe";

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

describe("avatar studio", () => {
  const saved = { kind: "being", person: DEFAULT_AVATAR, being: DEFAULT_BEING } as const;

  it("opens a person saved before Holo beings existed", () => {
    const person = { ...DEFAULT_AVATAR, hair: "bun" };
    expect(parseStudio(person)).toEqual({ kind: "person", person, being: DEFAULT_BEING });
  });

  it("keeps only studios made of the listed choices", () => {
    expect(parseStudio(JSON.parse(JSON.stringify({ ...saved, extra: 1, being: { ...DEFAULT_BEING, extra: "x" } })))).toEqual(saved);
    for (const bad of [
      null,
      [],
      "being",
      DEFAULT_BEING,
      { ...saved, kind: "robot" },
      { ...saved, person: undefined },
      { ...saved, person: { ...DEFAULT_AVATAR, hair: "mohawk" } },
      { ...saved, being: null },
      { ...saved, being: [] },
      { ...saved, being: { ...DEFAULT_BEING, shape: "toString" } },
      { ...saved, being: { ...DEFAULT_BEING, mood: undefined } },
      { ...saved, being: { ...DEFAULT_BEING, smile: 0 } },
      { ...saved, being: { ...DEFAULT_BEING, ribbon: "<script>" } },
      { ...saved, being: { ...DEFAULT_BEING, topper: "hat" } },
      { ...saved, being: { ...DEFAULT_BEING, glow: 99 } },
      { ...saved, being: { ...DEFAULT_BEING, glow: "1" } },
      { ...saved, being: { ...DEFAULT_BEING, sky: -1 } },
    ]) {
      expect(parseStudio(bad)).toBeNull();
    }
  });

  it("only shuffles into valid beings", () => {
    for (let i = 0; i < 300; i++) {
      const being = randomBeing();
      expect(parseStudio({ ...saved, being })).toEqual({ ...saved, being });
    }
  });
});
