"use client";

import Link from "next/link";
import { useEffect, useRef, useState } from "react";

import { Avatar } from "@/components/ui/Avatar";
import { ChevronDown, FlipCamera, MessageCircle, Mic, MicOff, Monitor, PhoneOff, Video as VideoIcon, VideoOff, X } from "@/components/ui/Icons";
import type { Facing, VideoKind } from "@/lib/calls/call";
import type { HangoutPeer, HangoutView } from "@/lib/calls/hangout";

import { Control, Screen, Top } from "./CallScreen";
import { Video } from "./CallVideo";

export interface Face {
  name: string;
  avatar?: string | null;
}

/** Before going in: who is there, my camera if I want it, and joining muted. */
export function JoinHangout({
  title,
  inside,
  camera,
  onJoin,
  onClose,
}: {
  title: string;
  inside: Face[];
  camera: () => Promise<MediaStreamTrack>;
  onJoin: (options: { muted: boolean; camera: boolean }) => void;
  onClose: () => void;
}) {
  const [preview, setPreview] = useState<MediaStreamTrack | null>(null);
  const [problem, setProblem] = useState(false);
  const held = useRef<MediaStreamTrack | null>(null);
  const closed = useRef(false);
  useEffect(() => {
    closed.current = false;
    return () => {
      closed.current = true;
      held.current?.stop();
    };
  }, []);
  const toggle = async () => {
    setProblem(false);
    held.current?.stop();
    const on = !held.current;
    held.current = null;
    setPreview(null);
    if (!on) return;
    try {
      const track = await camera();
      if (closed.current || held.current) return track.stop();
      held.current = track;
      setPreview(track);
    } catch {
      setProblem(true);
    }
  };
  const join = (muted: boolean) => onJoin({ muted, camera: !!held.current });
  return (
    <Screen label={`Hangout in ${title}`} onEscape={onClose}>
      <Top
        name={title}
        left={
          <button type="button" className="call-screen__shrink" aria-label="Close" title="Close" onClick={onClose}>
            <X size={20} />
          </button>
        }
      >
        {inside.length === 0 ? "Nobody is here yet" : `${inside.map((f) => f.name).join(", ")} inside`}
      </Top>
      <div className="call-screen__middle">
        {preview ? (
          <Video track={preview} className="hangout-preview" label="Your camera" />
        ) : (
          <span className="hangout-faces">
            {inside.map((f, i) => (
              <Avatar key={i} src={f.avatar} alt={f.name} size="2xl" />
            ))}
          </span>
        )}
      </div>
      {problem && (
        <p className="call-screen__note" role="status">
          Camera unavailable
        </p>
      )}
      <div className="hangout-join">
        <button type="button" className="btn btn--primary" onClick={() => join(false)}>
          Join
        </button>
        <button type="button" className="btn hangout-join__quiet" onClick={() => join(true)}>
          Join muted
        </button>
        <button type="button" className="btn hangout-join__quiet" aria-pressed={!!preview} onClick={() => void toggle()}>
          {preview ? "Camera off" : "Camera on"}
        </button>
      </div>
    </Screen>
  );
}

const STATE_TEXT: Record<HangoutPeer["state"], string> = {
  connecting: "Connecting…",
  connected: "",
  failed: "Can’t connect",
  unverified: "Couldn’t verify",
};

function Tile({ face, video, note, screen, mirror }: { face: Face; video: MediaStreamTrack | null; note?: string; screen?: boolean; mirror?: boolean }) {
  return (
    <li className={`hangout-tile${screen ? " hangout-tile--screen" : ""}`}>
      {video ? (
        <Video track={video} className={mirror ? "hangout-tile__mirror" : "hangout-tile__video"} label={`Video from ${face.name}`} />
      ) : (
        <Avatar src={face.avatar} alt={face.name} size="2xl" />
      )}
      <span className="hangout-tile__name">
        {face.name}
        {note && <em role="status"> · {note}</em>}
      </span>
    </li>
  );
}

export function HangoutRoom({
  view,
  title,
  me,
  faceOf,
  onMute,
  onShow,
  onShrink,
  onLeave,
}: {
  view: HangoutView;
  title: string;
  me: Face;
  faceOf: (userId: string) => Face;
  onMute: () => void;
  onShow: (kind: VideoKind, facing?: Facing) => void;
  onShrink: () => void;
  onLeave: () => void;
}) {
  const over = view.phase === "ended";
  // Phones can watch a screen but not share one; they can flip the camera.
  const touch = !!window.matchMedia?.("(pointer: coarse)").matches;
  const canShare = !touch && !!navigator.mediaDevices?.getDisplayMedia;
  const cameraOn = view.sending === "camera";
  const count = view.peers.length + 1;
  return (
    <Screen label={`Hangout in ${title}`} onEscape={onShrink}>
      <Top
        name={title}
        left={
          !over && (
            <button type="button" className="call-screen__shrink" aria-label="Shrink" title="Shrink" onClick={onShrink}>
              <ChevronDown size={22} />
            </button>
          )
        }
      >
        {view.message ?? (view.phase === "joining" ? "Joining…" : count === 1 ? "Just you so far" : `${count} here`)}
      </Top>
      {view.notice && (
        <p className="call-screen__note" role="status">
          {view.notice}
        </p>
      )}
      <ul className="hangout-grid" data-count={count} aria-label="In the hangout">
        <Tile
          face={{ ...me, name: "You" }}
          video={view.local}
          screen={view.sending === "screen"}
          mirror={cameraOn && view.facing === "user"}
          note={view.muted ? "Muted" : undefined}
        />
        {view.peers.map((p) => (
          <Tile
            key={p.joinId}
            face={faceOf(p.userId)}
            video={p.receiving === "off" ? null : p.video}
            screen={p.receiving === "screen"}
            note={STATE_TEXT[p.state] || undefined}
          />
        ))}
      </ul>
      {!over && (
        <div className="call-screen__controls">
          <Control icon={view.muted ? <MicOff size={24} /> : <Mic size={24} />} label={view.muted ? "Unmute" : "Mute"} pressed={view.muted} onClick={onMute} />
          <Control
            icon={cameraOn ? <VideoIcon size={24} /> : <VideoOff size={24} />}
            label={cameraOn ? "Camera off" : "Camera"}
            pressed={cameraOn}
            onClick={() => onShow(cameraOn ? "off" : "camera")}
          />
          {touch && cameraOn && (
            <Control icon={<FlipCamera size={24} />} label="Flip" onClick={() => onShow("camera", view.facing === "user" ? "environment" : "user")} />
          )}
          {canShare && (
            <Control
              icon={<Monitor size={24} />}
              label={view.sending === "screen" ? "Stop sharing" : "Share screen"}
              pressed={view.sending === "screen"}
              onClick={() => onShow(view.sending === "screen" ? "off" : "screen")}
            />
          )}
          <Link href={`/app/c/${view.groupId}`} className="call-ctl" onClick={onShrink}>
            <span className="call-ctl__icon">
              <MessageCircle size={24} />
            </span>
            <span>Message</span>
          </Link>
          <Control icon={<PhoneOff size={24} />} label="Leave" tone="end" onClick={onLeave} />
        </div>
      )}
    </Screen>
  );
}
