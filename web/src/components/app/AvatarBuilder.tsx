"use client";

import { useEffect, useRef, useState } from "react";

import { AvatarArt, type Crop } from "@/lib/avatar/Art";
import {
  BACKGROUNDS,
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
  SKINS,
  type AvatarRecipe,
} from "@/lib/avatar/recipe";
import { keepAvatar, savedAvatar, svgToJpeg } from "@/lib/avatar/store";
import { AVATAR_SIDE } from "@/lib/avatars";

type Choice = { [K in keyof AvatarRecipe]: AvatarRecipe[K] extends string ? K : never }[keyof AvatarRecipe];
type Shade = { [K in keyof AvatarRecipe]: AvatarRecipe[K] extends number ? K : never }[keyof AvatarRecipe];

type Options = { field: Choice; list: readonly string[]; crop: Crop; label: string };
type Colors = { field: Shade; palette: readonly (string | readonly [string, string])[]; label: string };
type Section = { name: string; options?: Options[]; colors?: (r: AvatarRecipe) => Colors | null };

const NAMES: Record<string, string> = {
  none: "None",
  sidepart: "Side part",
  curlytop: "Curly top",
  full: "Full beard",
  cateye: "Cat eye",
  shades: "Sunglasses",
  tee: "T-shirt",
  oh: "Surprised",
  tongue: "Cheeky",
};
const nameOf = (v: string) => NAMES[v] ?? v.charAt(0).toUpperCase() + v.slice(1);

const hairColors = (label = "Hair colour"): Colors => ({ field: "hairColor", palette: HAIR_COLORS, label });

const SECTIONS: Section[] = [
  { name: "Face", options: [{ field: "face", list: FACES, crop: "head", label: "Face shape" }], colors: () => ({ field: "skin", palette: SKINS, label: "Skin" }) },
  { name: "Eyes", options: [{ field: "eyes", list: EYES, crop: "face", label: "Eyes" }], colors: () => ({ field: "eyeColor", palette: EYE_COLORS, label: "Eye colour" }) },
  { name: "Brows", options: [{ field: "brows", list: BROWS, crop: "face", label: "Brows" }], colors: () => hairColors("Brow colour") },
  { name: "Nose", options: [{ field: "nose", list: NOSES, crop: "face", label: "Nose" }] },
  { name: "Mouth", options: [{ field: "mouth", list: MOUTHS, crop: "face", label: "Mouth" }] },
  {
    name: "Hair",
    options: [{ field: "hair", list: HAIRS, crop: "head", label: "Hairstyle" }],
    colors: (r) => (r.hair === "hijab" || r.hair === "turban" ? { field: "accentColor", palette: CLOTHES, label: "Covering colour" } : hairColors()),
  },
  { name: "Beard", options: [{ field: "facialHair", list: FACIAL_HAIR, crop: "head", label: "Facial hair" }], colors: () => hairColors("Beard colour") },
  { name: "Outfit", options: [{ field: "outfit", list: OUTFITS, crop: "body", label: "Outfit" }], colors: () => ({ field: "outfitColor", palette: CLOTHES, label: "Colour" }) },
  { name: "Glasses", options: [{ field: "glasses", list: GLASSES, crop: "face", label: "Glasses" }] },
  { name: "Hat", options: [{ field: "hat", list: HATS, crop: "head", label: "Hat" }], colors: () => ({ field: "accentColor", palette: CLOTHES, label: "Hat colour" }) },
  {
    name: "Extras",
    options: [
      { field: "earrings", list: EARRINGS, crop: "head", label: "Earrings" },
      { field: "marks", list: MARKS, crop: "face", label: "Face details" },
    ],
  },
  { name: "Background", colors: () => ({ field: "bg", palette: BACKGROUNDS, label: "Background" }) },
];

/** Make an avatar. Every option is shown on your own face, so you see it before you pick it. */
export function AvatarBuilder({ onSave, onCancel, busy }: { onSave: (jpeg: Blob) => void; onCancel: () => void; busy: boolean }) {
  // Only opened by a tap, never rendered on the server, so this browser's saved avatar is safe to read here.
  const [r, setR] = useState<AvatarRecipe>(() => savedAvatar() ?? DEFAULT_AVATAR);
  const [section, setSection] = useState(SECTIONS[0]!);
  const [failed, setFailed] = useState(false);
  const [rolls, setRolls] = useState(0);
  const dialog = useRef<HTMLDialogElement>(null);
  const stage = useRef<HTMLDivElement>(null);
  const set = (change: Partial<AvatarRecipe>) => setR((prev) => ({ ...prev, ...change }));

  useEffect(() => dialog.current?.showModal(), []);

  const save = async () => {
    const svg = stage.current?.querySelector("svg");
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

  const colors = section.colors?.(r) ?? null;

  return (
    <dialog ref={dialog} className="avatar-studio" aria-label="Make your avatar" onClose={onCancel}>
      <div className="avatar-studio__stage" ref={stage}>
        <div key={rolls} className="avatar-studio__figure">
          <AvatarArt recipe={r} live title="Your avatar" />
        </div>
        <button
          type="button"
          className="avatar-studio__dice"
          aria-label="Surprise me"
          title="Surprise me"
          onClick={() => {
            setR(randomAvatar());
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

      <nav className="avatar-studio__tabs" role="tablist" aria-label="Parts">
        {SECTIONS.map((s) => (
          <button key={s.name} type="button" role="tab" aria-selected={s === section} onClick={() => setSection(s)}>
            {s.name}
          </button>
        ))}
      </nav>

      <div className="avatar-studio__panel" role="tabpanel" aria-label={section.name}>
        {colors && (
          <div className="avatar-studio__group" role="group" aria-label={colors.label}>
            <p className="avatar-studio__label">{colors.label}</p>
            <div className="avatar-studio__swatches">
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
        )}
        {section.options?.map((o) => (
          <div key={o.field} className="avatar-studio__group" role="group" aria-label={o.label}>
            <p className="avatar-studio__label">{o.label}</p>
            <div className="avatar-studio__grid">
              {o.list.map((v) => (
                <button key={v} type="button" className="avatar-studio__option" aria-label={nameOf(v)} aria-pressed={r[o.field] === v} onClick={() => set({ [o.field]: v })}>
                  <AvatarArt recipe={{ ...r, [o.field]: v }} crop={o.crop} />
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
