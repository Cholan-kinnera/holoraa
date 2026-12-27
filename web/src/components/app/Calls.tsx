"use client";

import { chatName, ownName } from "@/lib/messaging/look";
import Link from "next/link";
import { createContext, useContext, useEffect, useRef, useState, type ReactNode } from "react";

import { createCallIceAction, getCallConfigAction } from "@/app/app/messages/actions";
import { Avatar } from "@/components/ui/Avatar";
import { CallController, type CallView } from "@/lib/calls/call";
import { CallVideo } from "./CallVideo";
import { openDescription, sealDescription } from "@/lib/calls/signature";
import { device, trustsPeerKey } from "@/lib/e2e/client";
import { generateUuid } from "@/lib/messaging/useRealtimeSocket";
import { useMessaging } from "@/lib/messaging/useMessaging";
import { startRinging, unlockSounds } from "@/lib/sounds";

interface Calls {
  enabled: boolean;
  busy: boolean;
  /** withVideo turns on the caller's own camera, never the other person's. */
  start: (conversationId: string, peerId: string, withVideo?: boolean) => void;
}

const CallsContext = createContext<Calls | null>(null);
/** Null outside the app shell. */
export const useCalls = () => useContext(CallsContext);

const STATE_TEXT = { calling: "Calling…", ringing: "Ringing", incoming: "Ringing", connecting: "Connecting…" } as const;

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

function Incoming({ name, avatar, avatarName, onAccept, onDecline }: { name: string; avatar?: string | null; avatarName: string; onAccept: () => void; onDecline: () => void }) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    ref.current?.showModal();
    // On the dialog itself: a stray Enter must neither answer nor hang up.
    ref.current?.focus();
  }, []);
  return (
    <dialog
      ref={ref}
      className="call-incoming"
      tabIndex={-1}
      aria-labelledby="call-incoming-name"
      aria-describedby="call-incoming-note"
      onCancel={(e) => {
        e.preventDefault();
        onDecline();
      }}
    >
      <span className="call-incoming__ring">
        <Avatar src={avatar} alt={avatarName} size="2xl" />
      </span>
      <h2 id="call-incoming-name">{name}</h2>
      <p id="call-incoming-note" className="muted">
        Incoming call. Your camera stays off until you turn it on.
      </p>
      <div className="call__actions">
        <button type="button" className="btn call__end" onClick={onDecline}>
          Decline
        </button>
        <button type="button" className="btn btn--primary" onClick={onAccept}>
          Accept
        </button>
      </div>
    </dialog>
  );
}

/** Holds the one call of this tab above the pages, so it survives moving between chats. */
export function CallProvider({ userId, children }: { userId: string; children: ReactNode }) {
  const { subscribe, sendCall, conversations, connectionState } = useMessaging();
  const [enabled, setEnabled] = useState(false);
  const [view, setView] = useState<CallView | null>(null);
  const [remote, setRemote] = useState<MediaStream | null>(null);
  const [blocked, setBlocked] = useState(false);
  const [remoteVideo, setRemoteVideo] = useState<MediaStreamTrack | null>(null);
  const [localVideo, setLocalVideo] = useState<MediaStreamTrack | null>(null);
  const audio = useRef<HTMLAudioElement>(null);
  const [calls, setCalls] = useState<CallController | null>(null);

  useEffect(() => {
    const controller = new CallController({
      me: userId,
      send: sendCall,
      media: () => navigator.mediaDevices.getUserMedia({ audio: true }),
      camera: async (facingMode) => {
        const video = { facingMode, width: { ideal: 640 }, height: { ideal: 480 }, frameRate: { max: 24 } };
        return (await navigator.mediaDevices.getUserMedia({ video })).getVideoTracks()[0]!;
      },
      screen: async () =>
        (await navigator.mediaDevices.getDisplayMedia({ video: { frameRate: { max: 15 } } })).getVideoTracks()[0]!,
      peer: (config) => new RTCPeerConnection(config),
      ice: async (callId) => {
        const res = await createCallIceAction(callId);
        if (!res.ok) throw new Error(res.message);
        return res;
      },
      seal: async (context, role, sdp) => sealDescription(await device(), context, role, sdp),
      open: (context, role, data) =>
        openDescription(data, context, role, (key) => trustsPeerKey(userId, context.conversationId, context.from, key)),
      uuid: generateUuid,
      onChange: setView,
      onRemote: setRemote,
      onRemoteVideo: setRemoteVideo,
      onLocalVideo: setLocalVideo,
    });
    const off = subscribe("call.signal", (payload) => controller.receive(payload));
    const leave = () => controller.dispose();
    window.addEventListener("pagehide", leave);
    // The controller lives exactly as long as this subscription.
    const ready = window.setTimeout(() => setCalls(controller), 0);
    return () => {
      window.clearTimeout(ready);
      window.removeEventListener("pagehide", leave);
      off();
      controller.dispose();
    };
  }, [userId, sendCall, subscribe]);

  useEffect(() => {
    getCallConfigAction()
      .then((res) => setEnabled(res.ok && res.enabled))
      .catch(() => {});
  }, []);

  useEffect(() => {
    if (connectionState !== "CONNECTED") calls?.offline();
  }, [connectionState, calls]);

  const phase = view?.phase;
  useEffect(() => {
    if (phase === "incoming") return startRinging("incoming");
    if (phase === "ringing") return startRinging("ringback");
  }, [phase]);

  useEffect(() => {
    const el = audio.current;
    if (!el) return;
    el.srcObject = remote;
    if (remote) el.play().then(() => setBlocked(false), () => setBlocked(true));
  }, [remote]);

  const chat = view ? conversations.find((c) => c.id === view.conversationId) : undefined;
  const peer = chat?.peer;
  const name = chat ? chatName(chat) : "Someone";
  const callId = view?.callId;
  // Shrunk for this call only: the next one opens full.
  const [smallFor, setSmallFor] = useState<string | null>(null);
  const small = view?.phase === "active" && smallFor === callId;
  const hasVideo = !small && view?.phase === "active" && (view.sending !== "off" || view.receiving !== "off");
  // Phones can watch a screen but not share one; they can flip the camera.
  const touch = typeof window !== "undefined" && !!window.matchMedia?.("(pointer: coarse)").matches;
  const canShare = !touch && typeof navigator !== "undefined" && !!navigator.mediaDevices?.getDisplayMedia;

  return (
    <CallsContext.Provider
      value={{
        enabled,
        busy: !!view && view.phase !== "ended",
        start: (conversationId, peerId, withVideo) => {
          unlockSounds();
          void calls?.start(conversationId, peerId, withVideo);
        },
      }}
    >
      {children}
      <audio ref={audio} autoPlay />
      {view?.phase === "incoming" && (
        <Incoming
          name={name}
          avatarName={peer ? ownName(peer) : name}
          avatar={peer?.avatarUrl}
          onAccept={() => {
            unlockSounds();
            void calls?.accept();
          }}
          onDecline={() => calls?.decline()}
        />
      )}
      {view && view.phase !== "incoming" && (
        <section className={`call-bar${hasVideo ? " call-bar--video" : ""}${small ? " call-bar--small" : ""}`} aria-label="Call">
          {hasVideo && (
            <CallVideo
              name={name}
              remote={view.receiving === "off" ? null : remoteVideo}
              local={localVideo}
              mirror={view.sending === "camera" && view.facing === "user"}
            />
          )}
          {view.sending === "screen" && view.phase === "active" && (
            <p className="call__sharing" role="status">
              You are sharing your screen
            </p>
          )}
          {/* Shrunk, your own picture is hidden: never let the camera run unseen. */}
          {small && view.sending === "camera" && (
            <p className="call__sharing" role="status">
              Your camera is on
            </p>
          )}
          {view.receiving === "screen" && view.phase === "active" && !small && (
            <p className="call__sharing" role="status">
              {name} is sharing their screen
            </p>
          )}
          {view.weak && view.phase === "active" && (
            <p className="call__sharing call__weak" role="status">
              Weak connection
            </p>
          )}
          {view.notice && view.phase === "active" && (
            <p className="call__sharing" role="status">
              {view.notice}
            </p>
          )}
          <Avatar src={peer?.avatarUrl} alt={peer ? ownName(peer) : name} size="lg" />
          <span className="call-bar__who">
            <Link href={`/app/c/${view.conversationId}`} className="person__name">
              {name}
            </Link>
            <span className="person__note">
              {view.phase === "active" && view.since ? (
                <Timer since={view.since} />
              ) : (
                <span role="status">{view.phase === "ended" ? view.message : STATE_TEXT[view.phase as keyof typeof STATE_TEXT]}</span>
              )}
            </span>
          </span>
          {view.phase === "active" && (
            <button type="button" className="btn btn--ghost btn--sm" aria-expanded={!small} onClick={() => setSmallFor(small ? null : view.callId)}>
              {small ? "More" : "Shrink"}
            </button>
          )}
          {view.phase !== "ended" && (
            <span className="call__actions">
              {blocked && remote && (
                <button
                  type="button"
                  className="btn btn--primary btn--sm"
                  onClick={() => void audio.current?.play().then(() => setBlocked(false), () => {})}
                >
                  Tap to hear
                </button>
              )}
              <button type="button" className="btn btn--ghost btn--sm" aria-pressed={view.muted} onClick={() => calls?.toggleMute()}>
                {view.muted ? "Unmute" : "Mute"}
              </button>
              {view.phase === "active" && !small && (
                <>
                  <button
                    type="button"
                    className="btn btn--ghost btn--sm"
                    aria-pressed={view.sending === "camera"}
                    onClick={() => void calls?.show(view.sending === "camera" ? "off" : "camera")}
                  >
                    {view.sending === "camera" ? "Camera off" : "Camera"}
                  </button>
                  {touch && view.sending === "camera" && (
                    <button
                      type="button"
                      className="btn btn--ghost btn--sm"
                      onClick={() => void calls?.show("camera", view.facing === "user" ? "environment" : "user")}
                    >
                      Flip
                    </button>
                  )}
                  {canShare && (
                    <button
                      type="button"
                      className="btn btn--ghost btn--sm"
                      aria-pressed={view.sending === "screen"}
                      onClick={() => void calls?.show(view.sending === "screen" ? "off" : "screen")}
                    >
                      {view.sending === "screen" ? "Stop sharing" : "Share screen"}
                    </button>
                  )}
                </>
              )}
              <button type="button" className="btn btn--sm call__end" autoFocus onClick={() => calls?.hangUp()}>
                End
              </button>
            </span>
          )}
        </section>
      )}
    </CallsContext.Provider>
  );
}
