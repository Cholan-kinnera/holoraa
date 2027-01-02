/**
 * An avatar is a recipe of fixed choices. Every choice is a name from a list
 * below, so a saved recipe is easy to check and can never point at anything else.
 */

export const SKINS = ["#ffdfc4", "#f6cba5", "#eab38a", "#d99a6c", "#c68150", "#a8683d", "#8a5230", "#6e3f24", "#55301b", "#3f2314"] as const;
export const HAIR_COLORS = ["#1a1412", "#3a2519", "#5c3a24", "#8a5a34", "#b7793f", "#d9a75c", "#eed39a", "#a63d2a", "#8c8a90", "#e9e6e1", "#5b4bd6", "#e0679a"] as const;
export const EYE_COLORS = ["#3b2314", "#6b4226", "#8a6a2f", "#4a7a4c", "#3f6fa8", "#6b7785"] as const;
export const CLOTHES = ["#4f5bd5", "#2f9e8f", "#f2b33d", "#e4575f", "#8e5cd9", "#f07fae", "#3a3f52", "#f4f1ea", "#5aa9e6", "#7fb069", "#c46a2d", "#1e2030"] as const;
export const BACKGROUNDS = [
  ["#c7d0ff", "#8a97f2"],
  ["#ffd9c2", "#f29b7a"],
  ["#cdeedd", "#6cc29e"],
  ["#ecd9ff", "#a985e6"],
  ["#fff1bf", "#f2c14e"],
  ["#d3ecff", "#6fb2ee"],
  ["#ffd6e5", "#ef86ad"],
  ["#2b2f4a", "#151829"],
] as const;

export const FACES = ["oval", "round", "square", "heart", "long"] as const;
export const EYES = ["round", "almond", "big", "lashes", "happy", "sleepy", "wink"] as const;
export const BROWS = ["natural", "thick", "arched", "straight", "raised", "none"] as const;
export const NOSES = ["button", "soft", "round", "long", "wide"] as const;
export const MOUTHS = ["smile", "grin", "laugh", "smirk", "calm", "tongue", "oh"] as const;
export const FACIAL_HAIR = ["none", "stubble", "moustache", "goatee", "beard", "full"] as const;
export const HAIRS = [
  "short",
  "sidepart",
  "quiff",
  "buzz",
  "curlytop",
  "afro",
  "waves",
  "bob",
  "long",
  "ponytail",
  "bun",
  "braids",
  "locs",
  "bald",
  "hijab",
  "turban",
] as const;
export const OUTFITS = ["tee", "hoodie", "shirt", "sweater", "jacket", "kurta", "turtleneck", "tank", "blouse"] as const;
export const BODIES = ["slim", "regular", "curvy", "broad", "plus"] as const;
export const BOTTOMS = ["jeans", "trousers", "joggers", "shorts", "skirt", "longskirt"] as const;
export const SHOES = ["sneakers", "boots", "sandals", "loafers", "heels"] as const;
export const GLASSES = ["none", "round", "square", "cateye", "shades"] as const;
export const HATS = ["none", "beanie", "cap"] as const;
export const EARRINGS = ["none", "studs", "hoops"] as const;
export const MARKS = ["none", "freckles", "mole", "blush"] as const;

type Of<T extends readonly unknown[]> = T[number];

export type AvatarRecipe = {
  v: 3;
  skin: number;
  body: Of<typeof BODIES>;
  face: Of<typeof FACES>;
  eyes: Of<typeof EYES>;
  eyeColor: number;
  brows: Of<typeof BROWS>;
  nose: Of<typeof NOSES>;
  mouth: Of<typeof MOUTHS>;
  hair: Of<typeof HAIRS>;
  hairColor: number;
  /** A streak in the front of the hair: an index into HAIR_COLORS, or -1 for none. */
  highlight: number;
  facialHair: Of<typeof FACIAL_HAIR>;
  outfit: Of<typeof OUTFITS>;
  outfitColor: number;
  bottom: Of<typeof BOTTOMS>;
  bottomColor: number;
  shoes: Of<typeof SHOES>;
  shoesColor: number;
  /** A head covering's colour, and the hat's. */
  accentColor: number;
  glasses: Of<typeof GLASSES>;
  hat: Of<typeof HATS>;
  earrings: Of<typeof EARRINGS>;
  marks: Of<typeof MARKS>;
  bg: number;
};

/** What an avatar saved before it had a body gets. */
const V3_DEFAULTS = { v: 3, body: "regular", bottom: "jeans", bottomColor: 6, shoes: "sneakers", shoesColor: 7, highlight: -1 } as const;

export const DEFAULT_AVATAR: AvatarRecipe = {
  ...V3_DEFAULTS,
  skin: 4,
  face: "oval",
  eyes: "round",
  eyeColor: 0,
  brows: "natural",
  nose: "button",
  mouth: "smile",
  hair: "short",
  hairColor: 0,
  facialHair: "none",
  outfit: "hoodie",
  outfitColor: 0,
  accentColor: 4,
  glasses: "none",
  hat: "none",
  earrings: "none",
  marks: "none",
  bg: 0,
};

const LISTS = {
  body: BODIES,
  bottom: BOTTOMS,
  shoes: SHOES,
  face: FACES,
  eyes: EYES,
  brows: BROWS,
  nose: NOSES,
  mouth: MOUTHS,
  hair: HAIRS,
  facialHair: FACIAL_HAIR,
  outfit: OUTFITS,
  glasses: GLASSES,
  hat: HATS,
  earrings: EARRINGS,
  marks: MARKS,
} as const;

const COUNTS = {
  skin: SKINS.length,
  eyeColor: EYE_COLORS.length,
  hairColor: HAIR_COLORS.length,
  outfitColor: CLOTHES.length,
  bottomColor: CLOTHES.length,
  shoesColor: CLOTHES.length,
  accentColor: CLOTHES.length,
  bg: BACKGROUNDS.length,
} as const;

/** A saved recipe, or null if anything in it is not one of the choices. */
export function parseAvatar(raw: unknown): AvatarRecipe | null {
  if (typeof raw !== "object" || raw === null || Array.isArray(raw)) return null;
  let r = raw as Record<string, unknown>;
  if (r.v === 2) r = { ...r, ...V3_DEFAULTS };
  if (r.v !== 3) return null;
  const hl = r.highlight;
  if (typeof hl !== "number" || !Number.isInteger(hl) || hl < -1 || hl >= HAIR_COLORS.length) return null;
  const out: Record<string, unknown> = { v: 3, highlight: hl };
  for (const [key, list] of Object.entries(LISTS)) {
    if (!(list as readonly unknown[]).includes(r[key])) return null;
    out[key] = r[key];
  }
  for (const [key, count] of Object.entries(COUNTS)) {
    const n = r[key];
    if (!Number.isInteger(n) || (n as number) < 0 || (n as number) >= count) return null;
    out[key] = n;
  }
  return out as AvatarRecipe;
}

const pick = <T>(list: readonly T[], rnd: () => number) => list[Math.floor(rnd() * list.length)]!;
const some = <T>(list: readonly T[], none: T, chance: number, rnd: () => number) => (rnd() < chance ? pick(list.filter((x) => x !== none), rnd) : none);

/** A fresh, sensible avatar: mostly open eyes and a smile, extras now and then. */
export function randomAvatar(rnd: () => number = Math.random): AvatarRecipe {
  // Bald and coverings stay possible but rarer, so a shuffle mostly shows hair.
  const hair = rnd() < 0.85 ? pick(HAIRS.filter((h) => h !== "bald" && h !== "hijab" && h !== "turban"), rnd) : pick(["bald", "hijab", "turban"] as const, rnd);
  return {
    v: 3,
    body: pick(BODIES, rnd),
    skin: Math.floor(rnd() * SKINS.length),
    face: pick(FACES, rnd),
    eyes: pick(["round", "almond", "big", "lashes", "round", "almond"] as const, rnd),
    eyeColor: Math.floor(rnd() * EYE_COLORS.length),
    brows: pick(["natural", "thick", "arched", "straight"] as const, rnd),
    nose: pick(NOSES, rnd),
    mouth: pick(["smile", "grin", "smile", "laugh", "smirk", "calm"] as const, rnd),
    hair,
    hairColor: Math.floor(rnd() * 9),
    highlight: rnd() < 0.15 ? Math.floor(rnd() * HAIR_COLORS.length) : -1,
    facialHair: hair === "hijab" ? "none" : some(FACIAL_HAIR, "none", 0.25, rnd),
    outfit: pick(OUTFITS, rnd),
    outfitColor: Math.floor(rnd() * CLOTHES.length),
    bottom: pick(BOTTOMS, rnd),
    bottomColor: Math.floor(rnd() * CLOTHES.length),
    shoes: pick(SHOES, rnd),
    shoesColor: Math.floor(rnd() * CLOTHES.length),
    accentColor: Math.floor(rnd() * CLOTHES.length),
    glasses: some(GLASSES, "none", 0.3, rnd),
    hat: hair === "hijab" || hair === "turban" ? "none" : some(HATS, "none", 0.12, rnd),
    earrings: some(EARRINGS, "none", 0.2, rnd),
    marks: some(MARKS, "none", 0.3, rnd),
    bg: Math.floor(rnd() * BACKGROUNDS.length),
  };
}
