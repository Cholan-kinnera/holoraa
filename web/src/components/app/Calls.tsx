"use client";

import { chatName, ownName } from "@/lib/messaging/look";
import Link from "next/link";
import { createContext, useContext, useEffect, useRef, useState, type ReactNode } from "react";

import { createCallIceAction, getCallConfigAction } from "@/app/app/messages/actions";
import { Avatar } from "@/components/ui/Avatar";
import { Maximize2, Mic, MicOff, Monitor, PhoneOff, Video } from "@/components/ui/Icons";
import { CallController, type CallView } from "@/lib/calls/call";
import { CallScreen, CallStatus, IncomingCall } from "./CallScreen";
import { callCode } from "@/lib/calls/privacy";
import { openDescription, sealDescription } from "@/lib/calls/signature";
import { device, trustsPeerKey } from "@/lib/e2e/client";
import { generateUuid } from "@/lib/messaging/useRealtimeSocket";
import { useMessaging } from "@/lib/messaging/useMessaging";
import { playPop, startRinging, unlockSounds } from "@/lib/sounds";

interface Calls {
  enabled: boolean;
  busy: boolean;
  /** withVideo turns on the caller's own camera, never the other person's. */
  start: (conversationId: string, peerId: string, withVideo?: boolean) => void;
}

const CallsContext = createContext<Calls | null>(null);
/** Null outside the app shell. */
export const useCalls = () => useContext(CallsContext);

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
      media: () =>
        navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true } }),
      camera: async (facingMode) => {
        const video = { facingMode, width: { ideal: 1280 }, height: { ideal: 720 }, frameRate: { ideal: 30, max: 30 } };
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
      code: callCode,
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

  // A pop when it is picked up and when it ends. Unanswered rings here just stop.
  const lastPhase = useRef<typeof phase>(undefined);
  useEffect(() => {
    const before = lastPhase.current;
    lastPhase.current = phase;
    if (phase === "connecting") playPop("picked");
    else if ((!phase || phase === "ended") && before && before !== "incoming" && before !== "ended") playPop("ended");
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
  const small = !!callId && smallFor === callId;
  const person = { name, avatar: peer?.avatarUrl, avatarName: peer ? ownName(peer) : name };
  const sharing = view?.sending === "screen" ? "You are sharing your screen" : "Your camera is on";
  const hear = () => void audio.current?.play().then(() => setBlocked(false), () => {});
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
        <IncomingCall
          key={view.callId}
          {...person}
          onAccept={() => {
            unlockSounds();
            void calls?.accept();
          }}
          onDecline={() => {
            playPop("ended");
            calls?.decline();
          }}
        />
      )}
      {view && view.phase !== "incoming" && !small && (
        <CallScreen
          key={view.callId}
          {...person}
          view={view}
          callee={view.callee}
          remote={remoteVideo}
          local={localVideo}
          touch={touch}
          canShare={canShare}
          onHear={blocked && remote ? hear : undefined}
          onMute={() => calls?.toggleMute()}
          onShow={(kind, facing) => void calls?.show(kind, facing)}
          onShrink={() => setSmallFor(view.callId)}
          onEnd={() => calls?.hangUp()}
        />
      )}
      {view && small && (
        <section className="call-bar" aria-label="Call">
          <Avatar src={person.avatar} alt={person.avatarName} size="md" />
          {/* Shrunk, your own picture is hidden: never let the camera run unseen. */}
          {view.phase !== "ended" && (view.sending !== "off" || view.preview) && (
            <span className="call-bar__sharing" role="status" title={sharing}>
              {view.sending === "screen" ? <Monitor size={14} /> : <Video size={14} />}
              <span className="sr-only">{sharing}</span>
            </span>
          )}
          <span className="call-bar__who">
            <Link href={`/app/c/${view.conversationId}`} className="person__name">
              {name}
            </Link>
            <span className="person__note">
              <CallStatus view={view} />
              {view.weak && view.phase === "active" && <span className="call__weak" role="status"> Weak connection</span>}
            </span>
          </span>
          {view.phase !== "ended" && (
            <span className="call__actions">
              <button type="button" className="call-bar__btn" aria-label="More" title="Open the call" aria-expanded={false} onClick={() => setSmallFor(null)}>
                <Maximize2 size={18} />
              </button>
              <button
                type="button"
                className="call-bar__btn"
                aria-label={view.muted ? "Unmute" : "Mute"}
                title={view.muted ? "Unmute" : "Mute"}
                aria-pressed={view.muted}
                onClick={() => calls?.toggleMute()}
              >
                {view.muted ? <MicOff size={18} /> : <Mic size={18} />}
              </button>
              <button type="button" className="call-bar__btn call__end" aria-label="End" title="End the call" onClick={() => calls?.hangUp()}>
                <PhoneOff size={18} />
              </button>
            </span>
          )}
          {view.phase !== "ended" && blocked && remote && (
            <button type="button" className="btn btn--primary btn--sm call-bar__hear" onClick={hear}>
              Tap to hear
            </button>
          )}
        </section>
      )}
    </CallsContext.Provider>
  );
}
