import fs from "node:fs";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";

import { AvatarArt } from "./Art";
import { DEFAULT_AVATAR, EYES, FACES, FACIAL_HAIR, GLASSES, HAIRS, HATS, MOUTHS, OUTFITS, randomAvatar, type AvatarRecipe } from "./recipe";

const svg = (r: AvatarRecipe) => renderToStaticMarkup(<AvatarArt recipe={r} />);

/** Set AVATAR_SHEET=dir to write contact sheets for looking at the art. */
function sheet(name: string, recipes: AvatarRecipe[]) {
  const dir = process.env.AVATAR_SHEET;
  if (!dir) return;
  const cols = 6;
  const cells = recipes
    .map((r, i) => {
      // Each cell is its own render, so give its ids their own names.
      const one = svg(r).replace(/\bav[A-Za-z0-9]+/g, (m) => `${m}c${i}`);
      return `<g transform="translate(${(i % cols) * 410} ${Math.floor(i / cols) * 410})">${one.replace("<svg", '<svg width="400" height="400"')}</g>`;
    })
    .join("");
  const rows = Math.ceil(recipes.length / cols);
  fs.writeFileSync(`${dir}/${name}.svg`, `<svg xmlns="http://www.w3.org/2000/svg" width="${cols * 410}" height="${rows * 410}">${cells}</svg>`);
}

describe("avatar art", () => {
  it("draws every choice without breaking", () => {
    let seed = 7;
    const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
    const many = Array.from({ length: 60 }, () => randomAvatar(rnd));
    for (const r of many) expect(svg(r)).toMatch(/^<svg[\s\S]*<\/svg>$/);
    sheet("random", many.slice(0, 24));
    sheet("hair", HAIRS.map((hair, i) => ({ ...DEFAULT_AVATAR, hair, hairColor: i % 9, skin: i % 10, bg: i % 8 })));
    sheet("faces", [
      ...FACES.map((face) => ({ ...DEFAULT_AVATAR, face })),
      ...EYES.map((eyes, i) => ({ ...DEFAULT_AVATAR, eyes, eyeColor: i % 6 })),
      ...MOUTHS.map((mouth) => ({ ...DEFAULT_AVATAR, mouth })),
    ]);
    sheet("extras", [
      ...FACIAL_HAIR.map((facialHair) => ({ ...DEFAULT_AVATAR, facialHair, hairColor: 2 })),
      ...GLASSES.map((glasses) => ({ ...DEFAULT_AVATAR, glasses })),
      ...HATS.map((hat) => ({ ...DEFAULT_AVATAR, hat, hair: "long" as const })),
      ...OUTFITS.map((outfit, i) => ({ ...DEFAULT_AVATAR, outfit, outfitColor: i })),
    ]);
  });
});
