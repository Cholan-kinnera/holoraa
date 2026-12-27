"use client";

import { useEffect, useRef, useState, type RefObject } from "react";

import { closeFile, FileGoneError, openFile, showFile } from "@/lib/e2e/openFiles";
import { clock, type ChatFile } from "@/lib/messaging/reply";

type Loaded = { state: "wait" } | { state: "ready"; url: string } | { state: "gone" | "failed" };

/** Fetches and unlocks a file once its place in the chat comes near the screen. */
function useFile(id: string, key: string, mime: string, temporary: boolean, near: RefObject<Element | null>) {
  const [loaded, setLoaded] = useState<Loaded>({ state: "wait" });
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    const el = near.current;
    if (!el) return;
    let live = true;
    const seen = new IntersectionObserver(
      ([entry]) => {
        if (!entry?.isIntersecting) return;
        seen.disconnect();
        openFile(id, key, mime).then(
          (url) => live && setLoaded({ state: "ready", url }),
          (err) => live && setLoaded({ state: err instanceof FileGoneError ? "gone" : "failed" }),
        );
      },
      { rootMargin: "600px" },
    );
    seen.observe(el);
    return () => {
      live = false;
      seen.disconnect();
    };
  }, [id, key, mime, near, attempt]);
  useEffect(() => showFile(id), [id]);
  // A temporary one doesn't stay in memory after the chat is left.
  useEffect(() => (temporary ? () => closeFile(id) : undefined), [id, temporary]);
  const retry = () => {
    setLoaded({ state: "wait" });
    setAttempt((n) => n + 1);
  };
  return { loaded, retry };
}

export function FileBody({ id, file, temporary }: { id: string; file: ChatFile; temporary: boolean }) {
  return file.kind === "photo" ? <Photo id={id} file={file} temporary={temporary} /> : <Voice id={id} file={file} temporary={temporary} />;
}

function Missing({ what, state, retry }: { what: string; state: "gone" | "failed"; retry: () => void }) {
  return state === "gone" ? (
    <span className="file-missing">This {what} is no longer available. They clear after 30 days unless you keep them.</span>
  ) : (
    <span className="file-missing">
      Couldn’t open this {what}.{" "}
      <button type="button" className="link-button" onClick={retry}>
        Try again
      </button>
    </span>
  );
}

const HOLD_MS = 400;

function Photo({ id, file, temporary }: { id: string; file: Extract<ChatFile, { kind: "photo" }>; temporary: boolean }) {
  const ref = useRef<HTMLButtonElement>(null);
  const { loaded, retry } = useFile(id, file.key, "image/jpeg", temporary, ref);
  const [viewing, setViewing] = useState(false);
  const pressed = useRef(0);
  // The space is right before the photo arrives, so the chat never jumps.
  const scale = Math.min(1, 288 / file.w, 360 / file.h);
  const width = Math.max(48, Math.round(file.w * scale));
  const height = Math.max(48, Math.round(file.h * scale));
  if (loaded.state === "gone" || loaded.state === "failed") return <Missing what="photo" state={loaded.state} retry={retry} />;
  const url = loaded.state === "ready" ? loaded.url : null;
  return (
    <>
      <button
        type="button"
        ref={ref}
        className={url ? "photo" : "photo photo--wait"}
        aria-label="Open photo"
        disabled={!url}
        onPointerDown={() => {
          pressed.current = Date.now();
        }}
        onClick={(e) => {
          // Holding opens the message menu instead. Zero detail is the keyboard.
          if (e.detail === 0 || Date.now() - pressed.current < HOLD_MS) setViewing(true);
        }}
      >
        {/* eslint-disable-next-line @next/next/no-img-element -- decrypted in this tab; no server can resize it */}
        <img
          src={url ?? `data:image/svg+xml,${encodeURIComponent(`<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}"/>`)}`}
          width={width}
          height={height}
          alt=""
          draggable={false}
        />
      </button>
      {viewing && url && <Viewer url={url} onClose={() => setViewing(false)} />}
    </>
  );
}

function Viewer({ url, onClose }: { url: string; onClose: () => void }) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => ref.current?.showModal(), []);
  const close = () => ref.current?.close();
  const own = (e: { stopPropagation: () => void }) => e.stopPropagation(); // not the bubble's gestures
  return (
    <dialog
      ref={ref}
      className="viewer"
      aria-label="Photo"
      onClose={onClose}
      onPointerDown={own}
      onPointerMove={own}
      onPointerUp={own}
      onDoubleClick={own}
      onContextMenu={own}
      onKeyDown={own}
      onClick={(e) => {
        if (!(e.target as Element).closest("a, img")) close();
      }}
    >
      <span className="viewer__bar">
        <a className="btn btn--ghost" href={url} download="holoraa-photo.jpg">
          Save
        </a>
        <button type="button" className="btn btn--ghost" autoFocus>
          Close
        </button>
      </span>
      {/* eslint-disable-next-line @next/next/no-img-element -- as above */}
      <img src={url} alt="Photo, full size" />
    </dialog>
  );
}

/** The one voice note playing in this tab. */
let playing: HTMLAudioElement | null = null;

function Voice({ id, file, temporary }: { id: string; file: Extract<ChatFile, { kind: "voice" }>; temporary: boolean }) {
  const ref = useRef<HTMLSpanElement>(null);
  const audio = useRef<HTMLAudioElement>(null);
  const { loaded, retry } = useFile(id, file.key, file.mime, temporary, ref);
  const [on, setOn] = useState(false);
  const [at, setAt] = useState(0);
  if (loaded.state === "gone" || loaded.state === "failed") return <Missing what="voice note" state={loaded.state} retry={retry} />;
  const toggle = () => {
    const el = audio.current;
    if (!el) return;
    if (!el.paused) return el.pause();
    if (playing !== el) playing?.pause();
    playing = el;
    void el.play().catch(() => setOn(false));
  };
  const played = (at / file.secs) * file.wave.length;
  return (
    <span className="voice" ref={ref}>
      <button type="button" className="voice__play" aria-label={on ? "Pause voice note" : "Play voice note"} disabled={loaded.state !== "ready"} onClick={toggle}>
        <svg viewBox="0 0 20 20" width="18" height="18" aria-hidden="true" focusable="false">
          <path d={on ? "M5.5 4h3v12h-3zM11.5 4h3v12h-3z" : "M6 3.8c0-.6.6-.9 1.1-.6l9 6c.5.3.5 1 0 1.3l-9 6c-.5.4-1.1 0-1.1-.5Z"} fill="currentColor" />
        </svg>
      </button>
      <span className="voice__track">
        <svg viewBox={`0 0 ${file.wave.length * 4} 24`} preserveAspectRatio="none" aria-hidden="true" focusable="false">
          {[...file.wave].map((d, i) => {
            const h = 3 + Number(d) * 2.3;
            return <rect key={i} x={i * 4 + 0.75} y={12 - h / 2} width="2.5" height={h} rx="1.25" opacity={i < played ? 1 : 0.4} />;
          })}
        </svg>
        <input
          type="range"
          aria-label="Position in the voice note"
          aria-valuetext={`${clock(at)} of ${clock(file.secs)}`}
          min={0}
          max={file.secs}
          step={0.1}
          value={Math.min(at, file.secs)}
          disabled={loaded.state !== "ready"}
          onPointerDown={(e) => e.stopPropagation()} // sliding is not a swipe to reply
          onChange={(e) => {
            const to = Number(e.target.value);
            setAt(to);
            if (audio.current) audio.current.currentTime = to;
          }}
        />
      </span>
      <span className="voice__time">{clock(on || at > 0 ? at : file.secs)}</span>
      {loaded.state === "ready" && (
        <audio
          ref={audio}
          src={loaded.url}
          preload="metadata"
          onPlay={() => setOn(true)}
          onPause={() => setOn(false)}
          onTimeUpdate={(e) => setAt(e.currentTarget.currentTime)}
          onEnded={() => setAt(0)}
        />
      )}
    </span>
  );
}
