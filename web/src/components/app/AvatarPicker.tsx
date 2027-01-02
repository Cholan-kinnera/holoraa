"use client";

import { useState, useTransition } from "react";

import { chooseAvatarAction, uploadAvatarAction } from "@/app/app/actions";
import { AvatarBuilder } from "@/components/app/AvatarBuilder";
import { Avatar } from "@/components/ui/Avatar";
import type { User } from "@/lib/auth/flows";
import { AVATAR_SIDE, CHARACTERS, characterPath } from "@/lib/avatars";

/** Centre-crops a photo to a square JPEG. Redrawing also drops its metadata. */
async function toSquareJpeg(file: File): Promise<Blob> {
  const bitmap = await createImageBitmap(file);
  const side = Math.min(bitmap.width, bitmap.height);
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = AVATAR_SIDE;
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("no canvas");
  ctx.fillStyle = "#fff"; // JPEG has no transparency.
  ctx.fillRect(0, 0, AVATAR_SIDE, AVATAR_SIDE);
  ctx.drawImage(bitmap, (bitmap.width - side) / 2, (bitmap.height - side) / 2, side, side, 0, 0, AVATAR_SIDE, AVATAR_SIDE);
  bitmap.close();
  return new Promise((resolve, reject) =>
    canvas.toBlob((blob) => (blob ? resolve(blob) : reject(new Error("encode failed"))), "image/jpeg", 0.85),
  );
}

export function AvatarPicker({ user }: { user: User }) {
  const [error, setError] = useState<string | null>(null);
  const [busy, start] = useTransition();
  const [choosing, setChoosing] = useState(false);
  const [building, setBuilding] = useState(false);
  const name = user.displayName || user.username || user.email;

  const run = (work: () => Promise<{ ok: boolean; message?: string }>) =>
    start(async () => {
      setError(null);
      try {
        const res = await work();
        if (!res.ok) setError(res.message ?? "Couldn’t change your picture.");
      } catch {
        setError("Couldn’t use that picture. Try a JPEG or PNG photo.");
      }
    });

  return (
    <fieldset className="avatar-picker" disabled={busy}>
      <legend className="field__label">Profile picture</legend>
      <div className="avatar-picker__current">
        <Avatar key={user.avatarUrl ?? ""} src={user.avatarUrl} alt={name} size="2xl" />
        <button type="button" className="btn btn--ghost btn--sm" aria-expanded={choosing} onClick={() => setChoosing((v) => !v)}>
          {choosing ? "Done" : "Change photo"}
        </button>
      </div>
      {choosing && building && (
        <AvatarBuilder
          busy={busy}
          onCancel={() => setBuilding(false)}
          onSave={(jpeg) =>
            run(async () => {
              const data = new FormData();
              data.set("image", jpeg, "avatar.jpg");
              const res = await uploadAvatarAction(data);
              if (res.ok) setBuilding(false);
              return res;
            })
          }
        />
      )}
      {choosing && !building && (
        <>
          <div className="avatar-picker__actions">
            <button type="button" className="btn btn--primary" onClick={() => setBuilding(true)}>
              Make your avatar
            </button>
            <label className="btn btn--ghost avatar-picker__upload">
              {busy ? "Saving…" : "Upload a photo"}
              <input
                type="file"
                accept="image/jpeg,image/png,image/webp"
                className="sr-only"
                onChange={(e) => {
                  const file = e.target.files?.[0];
                  e.target.value = "";
                  if (!file) return;
                  run(async () => {
                    const data = new FormData();
                    data.set("image", await toSquareJpeg(file), "avatar.jpg");
                    return uploadAvatarAction(data);
                  });
                }}
              />
            </label>
            {user.avatarUrl && (
              <button type="button" className="link-button" onClick={() => run(() => chooseAvatarAction(null))}>
                Remove picture
              </button>
            )}
          </div>
          <p className="field__hint">Or pick a character. People you chat with see your picture; it isn’t end-to-end encrypted.</p>
          <div className="avatar-picker__grid">
            {CHARACTERS.map((c) => (
              <button
                key={c}
                type="button"
                className="avatar-picker__choice"
                aria-label={`Use the ${c} character`}
                aria-pressed={user.avatarUrl === characterPath(c)}
                onClick={() => run(() => chooseAvatarAction(characterPath(c)))}
              >
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img src={characterPath(c)} alt="" width={56} height={56} />
              </button>
            ))}
          </div>
        </>
      )}
      {error && (
        <p className="alert" role="alert">
          {error}
        </p>
      )}
    </fieldset>
  );
}
