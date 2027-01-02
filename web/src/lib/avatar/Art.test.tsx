import fs from "node:fs";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";

import { AvatarArt, type Crop } from "./Art";
import { BODIES, BOTTOMS, DEFAULT_AVATAR, EYES, FACES, FACIAL_HAIR, GLASSES, HAIRS, HATS, MOUTHS, OUTFITS, randomAvatar, SHOES, type AvatarRecipe } from "./recipe";

const svg = (r: AvatarRecipe, crop: Crop = "full", mannequin = false) => renderToStaticMarkup(<AvatarArt recipe={r} crop={crop} mannequin={mannequin} />);

/** Set AVATAR_SHEET=dir to write contact sheets for looking at the art. */
function sheet(name: string, recipes: AvatarRecipe[], crop: Crop = "full", mannequin = false) {
  const dir = process.env.AVATAR_SHEET;
  if (!dir) return;
  const cols = 6;
  const height = crop === "figure" ? 889 : 400;
  const cells = recipes
    .map((r, i) => {
      // Each cell is its own render, so give its ids their own names.
      const one = svg(r, crop, mannequin).replace(/\bav[A-Za-z0-9]+/g, (m) => `${m}c${i}`);
      return `<g transform="translate(${(i % cols) * 410} ${Math.floor(i / cols) * (height + 10)})">${one.replace("<svg", `<svg width="400" height="${height}"`)}</g>`;
    })
    .join("");
  const rows = Math.ceil(recipes.length / cols);
  fs.writeFileSync(`${dir}/${name}.svg`, `<svg xmlns="http://www.w3.org/2000/svg" width="${cols * 410}" height="${rows * (height + 10)}">${cells}</svg>`);
}

describe("avatar art", () => {
  it("draws every choice without breaking", () => {
    let seed = 7;
    const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
    const many = Array.from({ length: 60 }, () => randomAvatar(rnd));
    for (const r of many) {
      expect(svg(r)).toMatch(/^<svg[\s\S]*<\/svg>$/);
      expect(svg(r, "figure")).toMatch(/^<svg[\s\S]*<\/svg>$/);
    }
    sheet("figure", many.slice(0, 18), "figure");
    sheet(
      "bodies",
      (["tee", "tank"] as const).flatMap((outfit, row) =>
        [...BODIES, "regular" as const].map((body) => ({ ...DEFAULT_AVATAR, body, outfit, outfitColor: row + 1, bottom: row ? ("shorts" as const) : ("jeans" as const) })),
      ),
      "figure",
    );
    sheet("bottoms", BOTTOMS.map((bottom, i) => ({ ...DEFAULT_AVATAR, bottom, outfit: "tee" as const, bottomColor: i })), "figure");
    sheet("tops", OUTFITS.map((outfit, i) => ({ ...DEFAULT_AVATAR, outfit, outfitColor: i, highlight: 5, hair: "sidepart" as const })), "figure");
    sheet("shoes", SHOES.map((shoes, i) => ({ ...DEFAULT_AVATAR, shoes, shoesColor: i + 1, bottom: "shorts" as const })), "feet");
    sheet("mannequin", OUTFITS.map((outfit, i) => ({ ...DEFAULT_AVATAR, outfit, outfitColor: i })), "torso", true);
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
