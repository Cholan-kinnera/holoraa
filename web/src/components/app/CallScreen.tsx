"use client";

import Link from "next/link";
import { useEffect, useRef, useState, type ReactNode } from "react";

import { Avatar } from "@/components/ui/Avatar";
import { ChevronDown, FlipCamera, Lock, MessageCircle, Mic, MicOff, Monitor, Phone, PhoneOff, Video, VideoOff } from "@/components/ui/Icons";
import type { CallView, Facing, VideoKind } from "@/lib/calls/call";

import { CallVideo } from "./CallVideo";

const STATE_TEXT = { calling: "Calling…", ringing: "Ringing…", incoming: "Ringing…", connecting: "Connecting…" } as const;

function Timer({ since }: { since: number }) {
  const [now, setNow] = useState(since);
  useEffect(() => {
    const id = window.setInterval(() => setNow(Date.now()), 500);
    return () => window.clearInterval(id);
  }, []);
  const s = Math.max(0, Math.floor((now - since) / 1000));
  return (
    <span className="call__timer">
      {Math.floor(s / 60)}:{String(s % 60).padStart(2, "0")}
    </span>
  );
}

export function CallStatus({ view }: { view: CallView }) {
  if (view.phase === "active" && view.since) return <Timer since={view.since} />;
  return <span role="status">{view.phase === "ended" ? view.message : STATE_TEXT[view.phase as keyof typeof STATE_TEXT]}</span>;
}

export function Control({ icon, label, tone, pressed, onClick }: { icon: ReactNode; label: string; tone?: "end" | "accept"; pressed?: boolean; onClick: () => void }) {
  return (
    <button type="button" className={`call-ctl${tone ? ` call-ctl--${tone}` : ""}`} aria-pressed={pressed} onClick={onClick}>
      <span className="call-ctl__icon">{icon}</span>
      <span>{label}</span>
    </button>
  );
}

/** Fills the page and keeps what is under it out of reach. Escape runs onEscape. */
export function Screen({ label, onEscape, children }: { label: string; onEscape: () => void; children: ReactNode }) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    ref.current?.showModal();
    // On the dialog itself: a stray Enter must neither answer nor hang up.
    ref.current?.focus();
  }, []);
  return (
    <dialog
      ref={ref}
      className="call-screen"
      tabIndex={-1}
      aria-label={label}
      onCancel={(e) => {
        e.preventDefault();
        onEscape();
      }}
    >
      {children}
    </dialog>
  );
}

export function Top({ name, children, left, right }: { name: ReactNode; children: ReactNode; left?: ReactNode; right?: ReactNode }) {
  return (
    <header className="call-screen__top">
      <span className="call-screen__side">{left}</span>
      <div className="call-screen__who">
        <h2>{name}</h2>
        <p>{children}</p>
      </div>
      {right ?? (
        <span className="call-screen__side call-screen__lock" role="img" aria-label="End-to-end encrypted" title="End-to-end encrypted">
          <Lock size={18} />
        </span>
      )}
    </header>
  );
}

interface Person {
  name: string;
  avatar?: string | null;
  avatarName: string;
}

export function IncomingCall({ name, avatar, avatarName, onAccept, onDecline }: Person & { onAccept: () => void; onDecline: () => void }) {
  return (
    <Screen label={name} onEscape={onDecline}>
      <Top name={name}>is calling you…</Top>
      <div className="call-screen__middle">
        <span className="call-screen__ring">
          <Avatar src={avatar} alt={avatarName} size="2xl" />
        </span>
      </div>
      <p className="call-screen__note">Your camera stays off until you turn it on.</p>
      <div className="call-screen__controls call-screen__controls--answer">
        <Control icon={<PhoneOff size={26} />} label="Decline" tone="end" onClick={onDecline} />
        <Control icon={<Phone size={26} />} label="Accept" tone="accept" onClick={onAccept} />
      </div>
    </Screen>
  );
}

export function CallScreen({
  view,
  name,
  avatar,
  avatarName,
  callee,
  remote,
  local,
  touch,
  canShare,
  onHear,
  onMute,
  onShow,
  onShrink,
  onEnd,
}: Person & {
  view: CallView;
  /** They rang me: my camera waits until we are connected. */
  callee: boolean;
  remote: MediaStreamTrack | null;
  local: MediaStreamTrack | null;
  touch: boolean;
  canShare: boolean;
  /** Set when the browser held back the sound until a tap. */
  onHear?: () => void;
  onMute: () => void;
  onShow: (kind: VideoKind, facing?: Facing) => void;
  onShrink: () => void;
  onEnd: () => void;
}) {
  const active = view.phase === "active";
  const over = view.phase === "ended";
  const theirs = active && view.receiving !== "off" ? remote : null;
  const mine = active || view.preview ? local : null;
  const cameraOn = view.sending === "camera" || !!view.preview;
  // Open by itself on a voice call; a picture keeps the space until asked.
  const [codeAsked, setCodeAsked] = useState<boolean>();
  const showCode = active && !!view.code && (codeAsked ?? !(theirs || mine));
  const notes = active
    ? [
        view.sending === "screen" && "You are sharing your screen",
        view.receiving === "screen" && `${name} is sharing their screen`,
        view.weak && "Weak connection",
        view.notice,
      ].filter(Boolean)
    : [];
  return (
    <Screen label={`Call with ${name}`} onEscape={onShrink}>
      <CallVideo
        name={name}
        remote={theirs}
        local={mine}
        screen={view.receiving === "screen"}
        fill={!active}
        mirror={cameraOn && view.facing === "user"}
      />
      <Top
        name={name}
        left={
          !over && (
            <button type="button" className="call-screen__shrink" aria-label="Shrink" title="Shrink" onClick={onShrink}>
              <ChevronDown size={22} />
            </button>
          )
        }
        right={
          active ? (
            <span className="call-screen__side">
              <button
                type="button"
                className="call-screen__shrink"
                aria-label="End-to-end encrypted. Check this call"
                title="End-to-end encrypted. Check this call"
                aria-expanded={showCode}
                onClick={() => setCodeAsked(!showCode)}
              >
                <Lock size={18} />
              </button>
            </span>
          ) : undefined
        }
      >
        <CallStatus view={view} />
      </Top>
      {showCode && (
        <div className="call-code">
          {view.code!.length > 0 ? (
            <>
              <ul aria-label="Check code">
                {view.code!.map((p, i) => (
                  <li key={i}>
                    <span aria-hidden="true">{p.emoji}</span>
                    {p.name}
                  </li>
                ))}
              </ul>
              <p>Read these out together. If {name} sees others, someone may be listening: hang up.</p>
            </>
          ) : (
            <p>This browser couldn’t make a check code.</p>
          )}
        </div>
      )}
      {active && view.code && !showCode && codeAsked === undefined && (
        <p className="call-screen__note call-screen__note--hint">Tap the lock to check nobody is listening</p>
      )}
      {notes.map((note) => (
        <p key={note as string} className="call-screen__note" role="status">
          {note}
        </p>
      ))}
      <div className="call-screen__middle">
        {!theirs && !(mine && !active) && (
          <span className={active || over ? "" : "call-screen__ring"}>
            <Avatar src={avatar} alt={avatarName} size="2xl" />
          </span>
        )}
      </div>
      {onHear && (
        <button type="button" className="btn btn--primary call-screen__hear" onClick={onHear}>
          Tap to hear
        </button>
      )}
      {!over && (
        <div className="call-screen__controls">
          <Control icon={view.muted ? <MicOff size={24} /> : <Mic size={24} />} label={view.muted ? "Unmute" : "Mute"} pressed={view.muted} onClick={onMute} />
          {(active || !callee) && (
            <Control
              icon={cameraOn ? <Video size={24} /> : <VideoOff size={24} />}
              label={cameraOn ? "Camera off" : "Camera"}
              pressed={cameraOn}
              onClick={() => onShow(cameraOn ? "off" : "camera")}
            />
          )}
          {active && touch && view.sending === "camera" && (
            <Control icon={<FlipCamera size={24} />} label="Flip" onClick={() => onShow("camera", view.facing === "user" ? "environment" : "user")} />
          )}
          {active && canShare && (
            <Control
              icon={<Monitor size={24} />}
              label={view.sending === "screen" ? "Stop sharing" : "Share screen"}
              pressed={view.sending === "screen"}
              onClick={() => onShow(view.sending === "screen" ? "off" : "screen")}
            />
          )}
          <Link href={`/app/c/${view.conversationId}`} className="call-ctl" onClick={onShrink}>
            <span className="call-ctl__icon">
              <MessageCircle size={24} />
            </span>
            <span>Message</span>
          </Link>
          <Control icon={<PhoneOff size={24} />} label="End" tone="end" onClick={onEnd} />
        </div>
      )}
    </Screen>
  );
}
