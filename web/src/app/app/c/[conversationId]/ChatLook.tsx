"use client";

import { useEffect, useRef, useState } from "react";

import { setChatLookAction } from "@/app/app/messages/actions";
import { CHAT_THEMES, CHAT_WALLPAPERS, type ChatTheme, type ChatWallpaper } from "@/lib/messaging/look";
import { useMessaging } from "@/lib/messaging/useMessaging";

/** Picks the chat's theme and wallpaper. The other person gets the change as an event. */
export function ChatLook({
  conversationId,
  theme,
  wallpaper,
  onClose,
}: {
  conversationId: string;
  theme: ChatTheme;
  wallpaper: ChatWallpaper;
  onClose: () => void;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => ref.current?.showModal(), []);
  const { applyLook } = useMessaging();

  const pick = (nextTheme: ChatTheme, nextWallpaper: ChatWallpaper) => {
    setBusy(true);
    setError(null);
    void setChatLookAction(conversationId, nextTheme, nextWallpaper)
      .catch(() => ({ ok: false as const, message: "Couldn’t change the look." }))
      .then((res) => {
        setBusy(false);
        if (res.ok) applyLook(conversationId, nextTheme, nextWallpaper);
        else setError(res.message);
      });
  };

  return (
    <dialog ref={ref} className="chat-look" aria-labelledby="chat-look-title" onClose={onClose}>
      <h2 id="chat-look-title">Chat look</h2>
      <p className="muted">Changes it for both of you.</p>
      <fieldset disabled={busy}>
        <legend>Theme</legend>
        {CHAT_THEMES.map((t) => (
          <label key={t.id} className="chat-look__choice">
            <input type="radio" name="theme" checked={theme === t.id} onChange={() => pick(t.id, wallpaper)} />
            <span className="chat-look__swatch chat-look__swatch--theme" data-chat-theme={t.id} aria-hidden="true" />
            {t.label}
          </label>
        ))}
      </fieldset>
      <fieldset disabled={busy}>
        <legend>Wallpaper</legend>
        {CHAT_WALLPAPERS.map((w) => (
          <label key={w.id} className="chat-look__choice">
            <input type="radio" name="wallpaper" checked={wallpaper === w.id} onChange={() => pick(theme, w.id)} />
            <span className="chat-look__swatch" data-chat-wallpaper={w.id} aria-hidden="true" />
            {w.label}
          </label>
        ))}
      </fieldset>
      {error && (
        <p className="chat-look__error" role="alert">
          {error}
        </p>
      )}
      <form method="dialog">
        <button type="submit" className="btn btn--primary">
          Done
        </button>
      </form>
    </dialog>
  );
}
