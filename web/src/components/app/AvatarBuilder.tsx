"use client";

import { useEffect, useRef, useState } from "react";

import { AvatarArt, type Crop } from "@/lib/avatar/Art";
import { BeingArt } from "@/lib/avatar/BeingArt";
import {
  BACKGROUNDS,
  BEING_MOUTHS,
  BODIES,
  BOTTOMS,
  BROWS,
  CLOTHES,
  DEFAULT_AVATAR,
  DEFAULT_BEING,
  EARRINGS,
  EYE_COLORS,
  EYES,
  FACES,
  FACIAL_HAIR,
  GLASSES,
  GLOWS,
  HAIR_COLORS,
  HAIRS,
  HATS,
  MARKS,
  MOODS,
  MOUTHS,
  NOSES,
  OUTFITS,
  randomAvatar,
  randomBeing,
  RIBBONS,
  SHAPES,
  SHOES,
  SKIES,
  SKINS,
  TOPPERS,
  type AvatarRecipe,
  type BeingRecipe,
  type Studio,
} from "@/lib/avatar/recipe";
import { keepAvatar, savedAvatar, svgToJpeg } from "@/lib/avatar/store";
import { AVATAR_SIDE } from "@/lib/avatars";

type Recipe = AvatarRecipe | BeingRecipe;
/** The fields of a recipe that hold a name from a list, or a number in a palette. */
type Fields<R, V> = { [K in keyof R]: R[K] extends V ? K : never }[keyof R];
type Choice = Fields<AvatarRecipe, string> | Fields<BeingRecipe, string>;
type Shade = Exclude<Fields<AvatarRecipe, number>, "v"> | Fields<BeingRecipe, number>;

const KINDS = [
  ["person", "Person"],
  ["being", "Holo being"],
] as const;
const GROUPS = ["Avatar", "Fashion"] as const;

type Options = { field: Choice; list: readonly string[]; crop: Crop; label: string; mannequin?: boolean };
type Colors = { field: Shade; palette: readonly (string | readonly [string, string])[]; label: string; none?: boolean };
type Section = { group: (typeof GROUPS)[number] | "Being"; name: string; options?: Options[]; colors?: (person: AvatarRecipe) => Colors[] };

const NAMES: Record<string, string> = {
  none: "None",
  sidepart: "Side part",
  curlytop: "Curly top",
  full: "Full beard",
  cateye: "Cat eye",
  shades: "Sunglasses",
  tee: "T-shirt",
  tank: "Tank top",
  longskirt: "Long skirt",
  plus: "Plus size",
  oh: "Surprised",
  tongue: "Cheeky",
  love: "In love",
};
const nameOf = (v: string) => NAMES[v] ?? v.charAt(0).toUpperCase() + v.slice(1);

const hairColors = (label = "Hair colour"): Colors => ({ field: "hairColor", palette: HAIR_COLORS, label });

const clothes = (field: Shade, label = "Colour"): Colors[] => [{ field, palette: CLOTHES, label }];

const SECTIONS: Section[] = [
  { group: "Avatar", name: "Face", options: [{ field: "face", list: FACES, crop: "head", label: "Face shape" }], colors: () => [{ field: "skin", palette: SKINS, label: "Skin" }] },
  { group: "Avatar", name: "Eyes", options: [{ field: "eyes", list: EYES, crop: "face", label: "Eyes" }], colors: () => [{ field: "eyeColor", palette: EYE_COLORS, label: "Eye colour" }] },
  { group: "Avatar", name: "Brows", options: [{ field: "brows", list: BROWS, crop: "face", label: "Brows" }], colors: () => [hairColors("Brow colour")] },
  { group: "Avatar", name: "Nose", options: [{ field: "nose", list: NOSES, crop: "face", label: "Nose" }] },
  { group: "Avatar", name: "Mouth", options: [{ field: "mouth", list: MOUTHS, crop: "face", label: "Mouth" }] },
  {
    group: "Avatar",
    name: "Hair",
    options: [{ field: "hair", list: HAIRS, crop: "head", label: "Hairstyle" }],
    colors: (r) => {
      if (r.hair === "hijab" || r.hair === "turban") return clothes("accentColor", "Covering colour");
      if (r.hair === "bald") return [hairColors()];
      return [hairColors(), { field: "highlight", palette: HAIR_COLORS, label: "Highlight", none: true }];
    },
  },
  { group: "Avatar", name: "Beard", options: [{ field: "facialHair", list: FACIAL_HAIR, crop: "head", label: "Facial hair" }], colors: () => [hairColors("Beard colour")] },
  {
    group: "Avatar",
    name: "Extras",
    options: [
      { field: "earrings", list: EARRINGS, crop: "head", label: "Earrings" },
      { field: "marks", list: MARKS, crop: "face", label: "Face details" },
    ],
  },
  { group: "Avatar", name: "Body", options: [{ field: "body", list: BODIES, crop: "figure", label: "Body shape" }] },
  { group: "Fashion", name: "Top", options: [{ field: "outfit", list: OUTFITS, crop: "torso", label: "Top", mannequin: true }], colors: () => clothes("outfitColor") },
  { group: "Fashion", name: "Bottom", options: [{ field: "bottom", list: BOTTOMS, crop: "legs", label: "Bottom", mannequin: true }], colors: () => clothes("bottomColor") },
  { group: "Fashion", name: "Shoes", options: [{ field: "shoes", list: SHOES, crop: "feet", label: "Shoes", mannequin: true }], colors: () => clothes("shoesColor") },
  { group: "Fashion", name: "Glasses", options: [{ field: "glasses", list: GLASSES, crop: "face", label: "Glasses", mannequin: true }] },
  { group: "Fashion", name: "Hat", options: [{ field: "hat", list: HATS, crop: "head", label: "Hat", mannequin: true }], colors: () => clothes("accentColor", "Hat colour") },
  { group: "Fashion", name: "Background", colors: () => [{ field: "bg", palette: BACKGROUNDS, label: "Background" }] },
  { group: "Being", name: "Shape", options: [{ field: "shape", list: SHAPES, crop: "full", label: "Shape" }], colors: () => [{ field: "glow", palette: GLOWS, label: "Glow" }] },
  { group: "Being", name: "Eyes", options: [{ field: "mood", list: MOODS, crop: "face", label: "Eyes" }] },
  { group: "Being", name: "Mouth", options: [{ field: "smile", list: BEING_MOUTHS, crop: "face", label: "Mouth" }] },
  { group: "Being", name: "Ribbon", options: [{ field: "ribbon", list: RIBBONS, crop: "full", label: "Ribbon of light" }] },
  { group: "Being", name: "Topper", options: [{ field: "topper", list: TOPPERS, crop: "head", label: "Topper" }] },
  { group: "Being", name: "Background", colors: () => [{ field: "sky", palette: SKIES, label: "Background" }] },
];

function Art({ recipe, ...rest }: { recipe: Recipe; crop?: Crop; live?: boolean; mannequin?: boolean; title?: string }) {
  return "shape" in recipe ? <BeingArt recipe={recipe} crop={rest.crop} live={rest.live} title={rest.title} /> : <AvatarArt recipe={recipe} {...rest} />;
}

/** Make an avatar: a person or a Holo being. Every option is shown on your own one, so you see it before you pick it. */
export function AvatarBuilder({ onSave, onCancel, busy }: { onSave: (jpeg: Blob) => void; onCancel: () => void; busy: boolean }) {
  // Only opened by a tap, never rendered on the server, so this browser's saved avatar is safe to read here.
  const [history, setHistory] = useState<{ list: Studio[]; at: number }>(() => ({ list: [savedAvatar() ?? { kind: "person", person: DEFAULT_AVATAR, being: DEFAULT_BEING }], at: 0 }));
  const studio = history.list[history.at]!;
  const { kind } = studio;
  const r: Recipe = studio[kind];
  const valueOf = (field: Choice | Shade) => (r as Record<string, unknown>)[field];
  const [chosen, setSection] = useState(SECTIONS[0]!);
  // Switching or undoing between a person and a being can leave the open tab behind.
  const sections = SECTIONS.filter((s) => (s.group === "Being") === (kind === "being"));
  const section = sections.includes(chosen) ? chosen : sections[0]!;
  const [failed, setFailed] = useState(false);
  const [rolls, setRolls] = useState(0);
  const dialog = useRef<HTMLDialogElement>(null);
  const portrait = useRef<HTMLDivElement>(null);
  /** Adds a step to the history, dropping anything that was undone. Picking what is already picked is not a step. */
  const go = (change: (prev: Studio) => Studio) =>
    setHistory((h) => {
      const prev = h.list[h.at]!;
      const next = change(prev);
      if (JSON.stringify(next) === JSON.stringify(prev)) return h;
      return { list: [...h.list.slice(0, h.at + 1), next], at: h.at + 1 };
    });
  const set = (change: Partial<Recipe>) => go((prev) => ({ ...prev, [kind]: { ...prev[kind], ...change } }));
  const step = (by: 1 | -1) => setHistory((h) => ({ ...h, at: h.at + by }));

  useEffect(() => dialog.current?.showModal(), []);

  const save = async () => {
    const svg = portrait.current?.querySelector("svg");
    if (!svg) return;
    try {
      const jpeg = await svgToJpeg(svg, AVATAR_SIDE);
      keepAvatar(studio);
      setFailed(false);
      onSave(jpeg);
    } catch {
      setFailed(true);
    }
  };

  return (
    <dialog ref={dialog} className="avatar-studio" aria-label="Make your avatar" onClose={onCancel}>
      <div className={`avatar-studio__stage avatar-studio__stage--${kind}`}>
        <div key={rolls} className="avatar-studio__figure">
          <Art recipe={r} crop="figure" live title="Your avatar" />
        </div>
        {/* The profile picture is the portrait, not the whole figure. */}
        <div ref={portrait} hidden>
          <Art recipe={r} />
        </div>
        <div className="avatar-studio__kind" role="group" aria-label="Person or Holo being">
          {KINDS.map(([k, label]) => (
            <button key={k} type="button" aria-pressed={k === kind} onClick={() => go((prev) => ({ ...prev, kind: k }))}>
              {label}
            </button>
          ))}
        </div>
        <div className="avatar-studio__history">
          <button type="button" aria-label="Undo" title="Undo" disabled={history.at === 0} onClick={() => step(-1)}>
            <svg viewBox="0 0 24 24" width="20" height="20" aria-hidden="true">
              <path d="M9 5 4 10l5 5M4 10h10a6 6 0 0 1 0 12h-3" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
            </svg>
          </button>
          <button type="button" aria-label="Redo" title="Redo" disabled={history.at === history.list.length - 1} onClick={() => step(1)}>
            <svg viewBox="0 0 24 24" width="20" height="20" aria-hidden="true">
              <path d="m15 5 5 5-5 5m5-5H10a6 6 0 0 0 0 12h3" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
            </svg>
          </button>
        </div>
        <button
          type="button"
          className="avatar-studio__dice"
          aria-label="Surprise me"
          title="Surprise me"
          onClick={() => {
            set(kind === "being" ? randomBeing() : randomAvatar());
            setRolls((n) => n + 1);
          }}
        >
          <svg viewBox="0 0 24 24" width="22" height="22" aria-hidden="true">
            <rect x="3" y="3" width="18" height="18" rx="5" fill="none" stroke="currentColor" strokeWidth="2" />
            <circle cx="8.5" cy="8.5" r="1.6" fill="currentColor" />
            <circle cx="15.5" cy="15.5" r="1.6" fill="currentColor" />
            <circle cx="12" cy="12" r="1.6" fill="currentColor" />
          </svg>
        </button>
      </div>

      {kind === "person" && (
        <div className="avatar-studio__segment" role="group" aria-label="Avatar or fashion">
          {GROUPS.map((g) => (
            <button key={g} type="button" aria-pressed={g === section.group} onClick={() => g !== section.group && setSection(SECTIONS.find((s) => s.group === g)!)}>
              {g}
            </button>
          ))}
        </div>
      )}

      <nav className="avatar-studio__tabs" role="tablist" aria-label="Parts">
        {sections.filter((s) => s.group === section.group).map((s) => (
          <button key={s.name} type="button" role="tab" aria-selected={s === section} onClick={() => setSection(s)}>
            {s.name}
          </button>
        ))}
      </nav>

      <div className="avatar-studio__panel" role="tabpanel" aria-label={section.name}>
        {section.colors?.(studio.person).map((colors) => (
          <div key={colors.field} className="avatar-studio__group" role="group" aria-label={colors.label}>
            <p className="avatar-studio__label">{colors.label}</p>
            <div className="avatar-studio__swatches">
              {colors.none && (
                <button type="button" className="avatar-studio__swatch avatar-studio__swatch--none" aria-pressed={valueOf(colors.field) === -1} onClick={() => set({ [colors.field]: -1 })}>
                  None
                </button>
              )}
              {colors.palette.map((c, i) => (
                <button
                  key={i}
                  type="button"
                  className="avatar-studio__swatch"
                  aria-label={`${colors.label} ${i + 1}`}
                  aria-pressed={valueOf(colors.field) === i}
                  style={{ background: typeof c === "string" ? c : `radial-gradient(circle at 50% 38%, ${c[0]}, ${c[1]})` }}
                  onClick={() => set({ [colors.field]: i })}
                />
              ))}
            </div>
          </div>
        ))}
        {section.options?.map((o) => (
          <div key={o.field} className="avatar-studio__group" role="group" aria-label={o.label}>
            <p className="avatar-studio__label">{o.label}</p>
            <div className="avatar-studio__grid">
              {o.list.map((v) => (
                <button key={v} type="button" className="avatar-studio__option" aria-label={nameOf(v)} aria-pressed={valueOf(o.field) === v} onClick={() => set({ [o.field]: v })}>
                  <Art recipe={{ ...r, [o.field]: v }} crop={o.crop} mannequin={o.mannequin} />
                  <span aria-hidden="true">{nameOf(v)}</span>
                </button>
              ))}
            </div>
          </div>
        ))}
      </div>

      {failed && (
        <p className="alert" role="alert">
          Your avatar couldn’t be saved as a picture. Try again.
        </p>
      )}
      <footer className="avatar-studio__actions">
        <button type="button" className="btn btn--ghost" onClick={() => dialog.current?.close()}>
          Cancel
        </button>
        <button type="button" className="btn btn--primary" disabled={busy} onClick={() => void save()}>
          {busy ? "Saving…" : "Use this avatar"}
        </button>
      </footer>
    </dialog>
  );
}
