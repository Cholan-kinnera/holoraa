"use client";

import { useEffect, useRef, useState } from "react";

import { AvatarArt, type Crop } from "@/lib/avatar/Art";
import {
  BACKGROUNDS,
  BODIES,
  BOTTOMS,
  BROWS,
  CLOTHES,
  DEFAULT_AVATAR,
  EARRINGS,
  EYE_COLORS,
  EYES,
  FACES,
  FACIAL_HAIR,
  GLASSES,
  HAIR_COLORS,
  HAIRS,
  HATS,
  MARKS,
  MOUTHS,
  NOSES,
  OUTFITS,
  randomAvatar,
  SHOES,
  SKINS,
  type AvatarRecipe,
} from "@/lib/avatar/recipe";
import { keepAvatar, savedAvatar, svgToJpeg } from "@/lib/avatar/store";
import { AVATAR_SIDE } from "@/lib/avatars";

type Choice = { [K in keyof AvatarRecipe]: AvatarRecipe[K] extends string ? K : never }[keyof AvatarRecipe];
type Shade = { [K in keyof AvatarRecipe]: AvatarRecipe[K] extends number ? K : never }[keyof AvatarRecipe];

const GROUPS = ["Avatar", "Fashion"] as const;

type Options = { field: Choice; list: readonly string[]; crop: Crop; label: string; mannequin?: boolean };
type Colors = { field: Shade; palette: readonly (string | readonly [string, string])[]; label: string; none?: boolean };
type Section = { group: (typeof GROUPS)[number]; name: string; options?: Options[]; colors?: (r: AvatarRecipe) => Colors[] };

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
];

/** Make an avatar. Every option is shown on your own face, so you see it before you pick it. */
export function AvatarBuilder({ onSave, onCancel, busy }: { onSave: (jpeg: Blob) => void; onCancel: () => void; busy: boolean }) {
  // Only opened by a tap, never rendered on the server, so this browser's saved avatar is safe to read here.
  const [history, setHistory] = useState(() => ({ list: [savedAvatar() ?? DEFAULT_AVATAR], at: 0 }));
  const r = history.list[history.at]!;
  const [section, setSection] = useState(SECTIONS[0]!);
  const [failed, setFailed] = useState(false);
  const [rolls, setRolls] = useState(0);
  const dialog = useRef<HTMLDialogElement>(null);
  const portrait = useRef<HTMLDivElement>(null);
  /** Adds a step to the history, dropping anything that was undone. Picking what is already picked is not a step. */
  const set = (change: Partial<AvatarRecipe>) =>
    setHistory((h) => {
      const prev = h.list[h.at]!;
      const next = { ...prev, ...change };
      if (JSON.stringify(next) === JSON.stringify(prev)) return h;
      return { list: [...h.list.slice(0, h.at + 1), next], at: h.at + 1 };
    });
  const step = (by: 1 | -1) => setHistory((h) => ({ ...h, at: h.at + by }));

  useEffect(() => dialog.current?.showModal(), []);

  const save = async () => {
    const svg = portrait.current?.querySelector("svg");
    if (!svg) return;
    try {
      const jpeg = await svgToJpeg(svg, AVATAR_SIDE);
      keepAvatar(r);
      setFailed(false);
      onSave(jpeg);
    } catch {
      setFailed(true);
    }
  };


  return (
    <dialog ref={dialog} className="avatar-studio" aria-label="Make your avatar" onClose={onCancel}>
      <div className="avatar-studio__stage">
        <div key={rolls} className="avatar-studio__figure">
          <AvatarArt recipe={r} crop="figure" live title="Your avatar" />
        </div>
        {/* The profile picture is the portrait, not the whole figure. */}
        <div ref={portrait} hidden>
          <AvatarArt recipe={r} />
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
            set(randomAvatar());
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

      <div className="avatar-studio__segment" role="group" aria-label="Avatar or fashion">
        {GROUPS.map((g) => (
          <button key={g} type="button" aria-pressed={g === section.group} onClick={() => g !== section.group && setSection(SECTIONS.find((s) => s.group === g)!)}>
            {g}
          </button>
        ))}
      </div>

      <nav className="avatar-studio__tabs" role="tablist" aria-label="Parts">
        {SECTIONS.filter((s) => s.group === section.group).map((s) => (
          <button key={s.name} type="button" role="tab" aria-selected={s === section} onClick={() => setSection(s)}>
            {s.name}
          </button>
        ))}
      </nav>

      <div className="avatar-studio__panel" role="tabpanel" aria-label={section.name}>
        {section.colors?.(r).map((colors) => (
          <div key={colors.field} className="avatar-studio__group" role="group" aria-label={colors.label}>
            <p className="avatar-studio__label">{colors.label}</p>
            <div className="avatar-studio__swatches">
              {colors.none && (
                <button type="button" className="avatar-studio__swatch avatar-studio__swatch--none" aria-pressed={r[colors.field] === -1} onClick={() => set({ [colors.field]: -1 })}>
                  None
                </button>
              )}
              {colors.palette.map((c, i) => (
                <button
                  key={i}
                  type="button"
                  className="avatar-studio__swatch"
                  aria-label={`${colors.label} ${i + 1}`}
                  aria-pressed={r[colors.field] === i}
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
                <button key={v} type="button" className="avatar-studio__option" aria-label={nameOf(v)} aria-pressed={r[o.field] === v} onClick={() => set({ [o.field]: v })}>
                  <AvatarArt recipe={{ ...r, [o.field]: v }} crop={o.crop} mannequin={o.mannequin} />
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
