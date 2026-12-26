import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

import { avatarTone, CHARACTERS, characterPath } from "./avatars";

describe("characters", () => {
  it("each has a picture and is accepted by the API", () => {
    const api = readFileSync(resolve(__dirname, "../../../backend/internal/profile/avatar.go"), "utf8");
    for (const name of CHARACTERS) {
      expect(existsSync(resolve(__dirname, `../../public${characterPath(name)}`))).toBe(true);
      expect(api).toContain(`"${name}"`);
    }
  });

  it("gives a name the same colour every time", () => {
    expect(avatarTone("JIVITESHREDDY")).toBe(avatarTone("JIVITESHREDDY"));
    expect(avatarTone("")).toMatch(/^avatar-tone-[0-5]$/);
  });
});
