// The state of the one voice call this tab can be in. No React and no globals:
// the browser and the network come in through CallDeps.

import type { CallSignal, CallSignalPayload, CallEndReason } from "@/lib/messaging/realtime-types";

import { evenVoice, type CallCode } from "./privacy";
import type { CallContext, SdpRole } from "./signature";

export interface IceConfig {
  iceServers: RTCIceServer[];
  relayOnly: boolean;
}

/** What a side is showing on top of the audio. */
export type VideoKind = "off" | "camera" | "screen";
export type Facing = "user" | "environment";

/** Caps what the relay carries, in bits per second (ADR 0014 has the sums). */
const MAX_BITRATE = { camera: 2_500_000, screen: 2_500_000 };

export interface CallDeps {
  me: string;
  /** False when the socket is not connected. */
  send: (signal: CallSignal) => boolean;
  media: () => Promise<MediaStream>;
  camera: (facing: Facing) => Promise<MediaStreamTrack>;
  screen: () => Promise<MediaStreamTrack>;
  peer: (config: RTCConfiguration) => RTCPeerConnection;
  ice: (callId: string) => Promise<IceConfig>;
  seal: (context: CallContext, role: SdpRole, sdp: string) => Promise<string>;
  /** The verified SDP. Throws when it can't be trusted. */
  open: (context: CallContext, role: SdpRole, data: string) => Promise<string>;
  /** The pictures both people can compare. */
  code: (callId: string, offer: string, answer: string) => Promise<CallCode>;
  uuid: () => string;
  onChange: (view: CallView | null) => void;
  onRemote: (stream: MediaStream | null) => void;
  onRemoteVideo: (track: MediaStreamTrack | null) => void;
  onLocalVideo: (track: MediaStreamTrack | null) => void;
}

export type CallPhase = "calling" | "ringing" | "incoming" | "connecting" | "active" | "ended";

export interface CallView {
  callId: string;
  conversationId: string;
  peerId: string;
  /** They rang me. */
  callee: boolean;
  phase: CallPhase;
  muted: boolean;
  sending: VideoKind;
  /** What the other side says it is showing. */
  receiving: VideoKind;
  facing: Facing;
  /** My camera is on but goes nowhere until we are connected. */
  preview?: boolean;
  /** The connection is poor or dropped for a moment. */
  weak?: boolean;
  /** A problem that doesn't end the call. */
  notice?: string;
  /** When audio connected (ms). */
  since?: number;
  /** The same on both screens, unless someone is in between. */
  code?: CallCode;
  /** Why it ended, in plain words. */
  message?: string;
}

const END_TEXT: Record<CallEndReason, string> = {
  hangup: "Call ended",
  declined: "Call declined",
  cancelled: "Call cancelled",
  unanswered: "No answer",
  busy: "Busy",
  unavailable: "They can’t take calls right now",
  limit: "Call limit reached. Try again later",
  elsewhere: "Answered on another device",
  failed: "Call failed",
};
const UNVERIFIED = "Couldn’t verify this call";

export const GATHER_TIMEOUT_MS = 5_000;
/** After a relay route over TCP: time for one over UDP, which doesn't lag. */
export const RELAY_SETTLE_MS = 500;
/** After one over UDP: only time for another network's. */
const UDP_SETTLE_MS = 50;
export const DISCONNECT_GRACE_MS = 15_000;
/** A fallback: the server's own ring timeout (45s) should end it first. */
export const RING_TIMEOUT_MS = 50_000;
const CONNECT_TIMEOUT_MS = 30_000;
const ENDED_SHOWN_MS = 3_000;
export const QUALITY_CHECK_MS = 4_000;
/** Above these, people start talking over each other or losing words. */
const WEAK_ROUND_TRIP_S = 0.5;
const WEAK_LOSS = 0.08;

interface Quality {
  received: number;
  lost: number;
  roundTrip: number;
}

/** Audio packets and round trip so far. Stays in this browser. */
async function measure(pc: RTCPeerConnection): Promise<Quality> {
  const q: Quality = { received: 0, lost: 0, roundTrip: 0 };
  (await pc.getStats()).forEach((r: RTCStats) => {
    if (r.type === "inbound-rtp" && (r as RTCInboundRtpStreamStats).kind === "audio") {
      q.received += (r as RTCInboundRtpStreamStats).packetsReceived ?? 0;
      q.lost += (r as RTCInboundRtpStreamStats).packetsLost ?? 0;
    } else if (r.type === "candidate-pair" && (r as RTCIceCandidatePairStats).nominated) {
      q.roundTrip = Math.max(q.roundTrip, (r as RTCIceCandidatePairStats).currentRoundTripTime ?? 0);
    }
  });
  return q;
}

interface Session {
  view: CallView;
  stream?: MediaStream;
  /** The offer as signed, which the answer is tied to. */
  offer?: string;
  /** The signed offer exactly as sent, for the check code. */
  sealedOffer?: string;
  /** The video slot every call has, empty until a camera or screen is put in it. */
  video?: RTCRtpSender;
  videoTrack?: MediaStreamTrack;
  /** Started as a video call: my camera is sent once we are connected. */
  withVideo?: boolean;
  /** Counts camera and share taps, so only the latest one takes effect. */
  videoRequest: number;
  /** Tells the other side what the slot holds. Encrypted like the media. */
  channel?: RTCDataChannel;
  audio?: RTCRtpSender;
  pc?: RTCPeerConnection;
  /** The callee gets its connection ready while the offer is on its way. */
  setup?: Promise<RTCPeerConnection | null>;
  callee: boolean;
  /** The other side knows about this call from this tab, so it must be told when it ends. */
  joined: boolean;
  /** The one remote description this call takes has arrived. */
  heard: boolean;
  timer?: ReturnType<typeof setTimeout>;
  drop?: ReturnType<typeof setTimeout>;
  quality?: ReturnType<typeof setInterval>;
}

export class CallController {
  private session: Session | null = null;

  constructor(private readonly deps: CallDeps) {}

  private live(s: Session) {
    return this.session === s && s.view.phase !== "ended";
  }

  private update(s: Session, change: Partial<CallView>) {
    s.view = { ...s.view, ...change };
    if (this.session === s) this.deps.onChange(s.view);
  }

  private signal(s: Session, kind: CallSignal["kind"], extra: Partial<CallSignal> = {}) {
    const { conversationId, callId } = s.view;
    return this.deps.send({ conversationId, callId, kind, ...extra });
  }

  private begin(view: Pick<CallView, "callId" | "conversationId" | "peerId" | "phase">): Session {
    if (this.session) this.release(this.session);
    const s: Session = { videoRequest: 0, view: { ...view, callee: view.phase === "incoming", muted: false, sending: "off", receiving: "off", facing: "user" }, callee: view.phase === "incoming", joined: false, heard: false };
    this.session = s;
    this.deps.onChange(s.view);
    return s;
  }

  private release(s: Session) {
    clearTimeout(s.timer);
    clearTimeout(s.drop);
    clearInterval(s.quality);
    s.stream?.getTracks().forEach((t) => t.stop());
    s.stream = undefined;
    s.videoTrack?.stop();
    if (s.videoTrack) this.deps.onLocalVideo(null);
    s.videoTrack = undefined;
    s.video = undefined;
    if (s.channel) s.channel.onmessage = s.channel.onopen = null;
    s.channel = undefined;
    if (s.pc) {
      s.pc.onconnectionstatechange = null;
      s.pc.ontrack = null;
      s.pc.close();
      s.pc = undefined;
      this.deps.onRemote(null);
      this.deps.onRemoteVideo(null);
    }
  }

  private after(s: Session, ms: number, reason: CallEndReason) {
    clearTimeout(s.timer);
    s.timer = setTimeout(() => this.finish(s, reason), ms);
  }

  /** Stops everything. No message closes the screen at once. */
  private close(s: Session, message?: string) {
    if (!this.live(s)) return;
    this.release(s);
    this.update(s, { phase: "ended", message });
    const clear = () => {
      if (this.session !== s) return;
      this.session = null;
      this.deps.onChange(null);
    };
    if (message) s.timer = setTimeout(clear, ENDED_SHOWN_MS);
    else clear();
  }

  /** Ends the call from this side and says so. */
  /** `null` closes without a message. */
  private finish(s: Session, reason: CallEndReason, message: string | null = END_TEXT[reason]) {
    if (!this.live(s)) return;
    if (s.joined) this.signal(s, "end", { reason });
    this.close(s, message ?? undefined);
  }

  /** Whether a call is on screen and not yet over. */
  get busy() {
    return !!this.session && this.session.view.phase !== "ended";
  }

  async start(conversationId: string, peerId: string, withVideo = false): Promise<void> {
    if (this.busy) return;
    const s = this.begin({ callId: this.deps.uuid(), conversationId, peerId, phase: "calling" });
    s.withVideo = withVideo;
    if (!(await this.takeMic(s))) return;
    if (!this.signal(s, "invite")) return this.close(s, "You’re offline");
    s.joined = true;
    this.update(s, { phase: "ringing" });
    this.after(s, RING_TIMEOUT_MS, "unanswered");
    // The camera button may have been used while the microphone was being asked for.
    if (s.withVideo && !s.videoTrack) await this.preview(s);
  }

  /** Shows me my own camera before the call connects. Nothing is sent. */
  private async preview(s: Session) {
    const request = ++s.videoRequest;
    s.withVideo = true;
    let track: MediaStreamTrack;
    try {
      track = await this.deps.camera(s.view.facing);
    } catch {
      return; // asked again, and explained, once connected
    }
    if (!this.live(s) || s.videoRequest !== request) return track.stop();
    s.videoTrack?.stop(); // never lose hold of a running camera
    s.videoTrack = track;
    this.update(s, { preview: true });
    this.deps.onLocalVideo(track);
  }

  /** The camera button before the call connects. Only the caller has one. */
  private async beforeConnected(s: Session, kind: VideoKind) {
    if (s.callee) return;
    if (kind === "camera") return this.preview(s);
    if (kind !== "off") return;
    s.withVideo = false;
    s.videoRequest++;
    s.videoTrack?.stop();
    s.videoTrack = undefined;
    this.update(s, { preview: false });
    this.deps.onLocalVideo(null);
  }

  async accept(): Promise<void> {
    const s = this.session;
    if (!s || s.view.phase !== "incoming") return;
    this.update(s, { phase: "connecting" });
    this.after(s, CONNECT_TIMEOUT_MS, "failed"); // replaces the ring timeout
    if (!(await this.takeMic(s))) return;
    if (!this.signal(s, "accept")) return this.close(s, "You’re offline");
    s.joined = true;
  }

  private async takeMic(s: Session): Promise<boolean> {
    try {
      const stream = await this.deps.media();
      if (!this.live(s)) {
        stream.getTracks().forEach((t) => t.stop());
        return false;
      }
      s.stream = stream;
      return true;
    } catch {
      // The caller has not invited yet; a callee tells the caller it failed.
      if (s.view.phase === "connecting") s.joined = true;
      this.finish(s, "failed", "Allow the microphone to make calls");
      return false;
    }
  }

  decline() {
    const s = this.session;
    if (!s || s.view.phase !== "incoming") return;
    s.joined = true;
    this.finish(s, "declined", null);
  }

  hangUp() {
    const s = this.session;
    if (!s) return;
    if (s.view.phase === "incoming") return this.decline();
    const unanswered = s.view.phase === "calling" || s.view.phase === "ringing";
    this.finish(s, unanswered ? "cancelled" : "hangup", null);
  }

  /**
   * The socket dropped. A call still being set up to ring may have ended unheard:
   * stop here. If it is still ringing for us, the server invites again.
   */
  offline() {
    const s = this.session;
    if (!s || !this.live(s)) return;
    const { phase } = s.view;
    if (phase === "incoming") this.close(s);
    else if (phase === "calling" || phase === "ringing") this.close(s, "You’re offline");
  }

  /** The page is going away. A call still only ringing here stays for other devices. */
  dispose() {
    const s = this.session;
    if (!s) return;
    if (s.view.phase === "incoming") this.close(s);
    else this.hangUp();
    clearTimeout(s.timer);
    this.session = null;
    this.deps.onChange(null);
  }

  toggleMute() {
    const s = this.session;
    if (!s?.stream) return;
    const muted = !s.view.muted;
    s.stream.getAudioTracks().forEach((t) => (t.enabled = !muted));
    this.update(s, { muted });
  }

  /** Turns the camera or screen share on or off. Sent only once the call is connected. */
  async show(kind: VideoKind, facing?: Facing, ready?: MediaStreamTrack): Promise<void> {
    const s = this.session;
    if (s && this.live(s) && s.view.phase !== "active") return this.beforeConnected(s, kind);
    if (!s?.video || s.view.phase !== "active") return;
    const sender = s.video;
    const side = facing ?? s.view.facing;
    const request = ++s.videoRequest;
    let track: MediaStreamTrack | undefined;
    if (kind !== "off") {
      const latest = () => this.live(s) && s.videoRequest === request;
      try {
        // Flipping: phones give one camera at a time, so let the old one go first.
        if (kind === "camera" && s.view.sending === "camera") s.videoTrack?.stop();
        track = ready ?? (await (kind === "camera" ? this.deps.camera(side) : this.deps.screen()));
      } catch {
        // Closing the screen picker is a choice, not a problem.
        if (!latest() || kind === "screen") return;
        await this.show("off");
        return this.update(s, { notice: "Camera unavailable" });
      }
      // A later tap or the end of the call wins over a slow prompt.
      if (!latest()) return track.stop();
    }
    // Held and shown before anything else is awaited: hanging up can always stop
    // it, and the screen never says "off" while something is being sent.
    if (s.videoTrack !== track) s.videoTrack?.stop();
    s.videoTrack = track;
    // The browser's own "Stop sharing" bar.
    if (track) track.onended = () => void (s.videoTrack === track && this.show("off"));
    this.update(s, { sending: kind, facing: side, notice: undefined });
    this.deps.onLocalVideo(track ?? null);
    const current = () => this.live(s) && s.videoTrack === track;
    try {
      if (track && kind !== "off") {
        // Capped before it is attached: without the cap nothing is sent.
        const params = sender.getParameters();
        if (!params.encodings.length) throw new Error("no way to cap this video");
        for (const encoding of params.encodings) encoding.maxBitrate = MAX_BITRATE[kind];
        // On a slow link a shared screen stays readable; a face stays smooth.
        params.degradationPreference = kind === "screen" ? "maintain-resolution" : "balanced";
        await sender.setParameters(params);
        if (!current()) return;
      }
      await sender.replaceTrack(track ?? null);
    } catch {
      if (!track || !current()) return;
      await this.show("off");
      return this.update(s, { notice: "Video isn’t available in this browser" });
    }
    if (current()) this.announce(s);
  }

  private announce(s: Session) {
    if (s.channel?.readyState === "open") s.channel.send(s.view.sending);
  }

  receive(p: CallSignalPayload): void {
    const mine = p.fromUserId === this.deps.me;
    const s = this.session;
    if (p.kind === "invite") {
      if (mine || s?.view.callId === p.callId) return;
      // Say nothing when busy here: an "end" would decline it on every device.
      // The server already refuses calls to someone who is in one.
      if (this.busy) return;
      const next = this.begin(
        { callId: p.callId, conversationId: p.conversationId, peerId: p.fromUserId, phase: "incoming" },
      );
      this.after(next, RING_TIMEOUT_MS + 5_000, "unanswered");
      return;
    }
    // Events reach every connection: only the call this tab holds matters.
    if (!s || !this.live(s) || s.view.callId !== p.callId) return;
    if (!mine && p.fromUserId !== s.view.peerId) return;
    const { phase } = s.view;

    if (p.kind === "end") {
      // Ringing here but settled by another of my devices: stop quietly.
      const quiet = p.reason === "elsewhere" || (mine && phase === "incoming");
      this.close(s, quiet ? undefined : END_TEXT[p.reason ?? "hangup"]);
      return;
    }
    if (p.kind === "accept") {
      if (mine) {
        // Answered on another device, unless this tab is the one that answered.
        if (!s.joined && (phase === "incoming" || phase === "connecting")) this.close(s);
        // The server took my answer, so it gives me relays now: don't wait for the offer.
        else if (s.joined && s.callee && phase === "connecting" && !s.setup) {
          s.setup = this.connect(s);
          s.setup.catch(() => {}); // answer() awaits it and reports the failure
        }
      } else if (phase === "ringing") {
        this.update(s, { phase: "connecting" });
        this.after(s, CONNECT_TIMEOUT_MS, "failed");
        void this.offer(s);
      }
      return;
    }
    if (mine || !p.data || phase !== "connecting" || !s.joined || s.heard) return;
    // A callee takes one offer, a caller one answer.
    if (p.kind === "offer" && s.callee) {
      s.heard = true;
      void this.answer(s, p.data);
    } else if (p.kind === "answer" && !s.callee && s.pc) {
      s.heard = true;
      void this.applyAnswer(s, p.data);
    }
  }

  private async connect(s: Session): Promise<RTCPeerConnection | null> {
    const { iceServers, relayOnly } = await this.deps.ice(s.view.callId);
    if (!this.live(s) || !s.stream) return null;
    const pc = this.deps.peer({
      iceServers,
      iceTransportPolicy: relayOnly ? "relay" : "all",
      bundlePolicy: "max-bundle",
      ...(s.callee && { iceCandidatePoolSize: 1 }), // finds its routes before the offer arrives
    });
    s.pc = pc;
    for (const track of s.stream.getTracks()) s.audio = pc.addTrack(track, s.stream);
    // The caller makes the video slot; the callee finds it in the offer.
    if (!s.callee) s.video = pc.addTransceiver("video", { direction: "sendrecv", streams: [s.stream] }).sender;
    const channel = pc.createDataChannel("state", { negotiated: true, id: 0 });
    s.channel = channel;
    channel.onopen = () => this.announce(s);
    channel.onmessage = (e) => {
      const kind: unknown = e.data;
      if (this.live(s) && (kind === "off" || kind === "camera" || kind === "screen")) this.update(s, { receiving: kind });
    };
    pc.ontrack = (e) => {
      if (e.track.kind === "video") this.deps.onRemoteVideo(e.track);
      else this.deps.onRemote(e.streams[0] ?? null);
    };
    pc.onconnectionstatechange = () => {
      if (!this.live(s)) return;
      const state = pc.connectionState;
      if (state === "failed") return this.finish(s, "failed");
      if (state === "disconnected") {
        s.drop ??= setTimeout(() => this.finish(s, "failed"), DISCONNECT_GRACE_MS);
        this.update(s, { weak: true });
        return;
      }
      clearTimeout(s.drop);
      s.drop = undefined;
      if (state === "connected") {
        clearTimeout(s.timer);
        this.update(s, { phase: "active", since: s.view.since ?? Date.now(), weak: false, preview: false });
        void this.putVoiceFirst(s);
        this.watch(s, pc);
        if (s.withVideo) {
          s.withVideo = false; // once: a reconnect must not turn it on again
          // One that was unplugged meanwhile is asked for again.
          void this.show("camera", undefined, s.videoTrack?.readyState === "live" ? s.videoTrack : undefined);
        }
      }
    };
    return pc;
  }

  /** On a slow connection the picture gives way before the voice does. */
  private async putVoiceFirst(s: Session) {
    try {
      const params = s.audio?.getParameters();
      if (!s.audio || !params?.encodings.length) return;
      for (const encoding of params.encodings) encoding.priority = "high";
      await s.audio.setParameters(params);
    } catch {
      // A hint only: the call works without it.
    }
  }

  /** Says so when the last few seconds were poor. */
  private watch(s: Session, pc: RTCPeerConnection) {
    clearInterval(s.quality);
    let before: Quality | null = null;
    s.quality = setInterval(() => {
      measure(pc).then(
        (now) => {
          if (!this.live(s) || pc.connectionState !== "connected") return;
          // The counts cover the whole call, so the first look only sets a baseline.
          const lost = before ? Math.max(0, now.lost - before.lost) : 0;
          const total = before ? lost + now.received - before.received : 0;
          before = now;
          const weak = now.roundTrip > WEAK_ROUND_TRIP_S || (total > 0 && lost / total > WEAK_LOSS);
          if (weak !== !!s.view.weak) this.update(s, { weak });
        },
        () => {}, // no numbers, no warning
      );
    }, QUALITY_CHECK_MS);
  }

  /** Sets the local description and sends it, signed, with its candidates in it. */
  private async describe(s: Session, pc: RTCPeerConnection, role: SdpRole) {
    await pc.setLocalDescription(role === "offer" ? await pc.createOffer() : await pc.createAnswer());
    await gathered(pc);
    if (!this.live(s)) return;
    const sdp = pc.localDescription?.sdp ?? "";
    if (role === "offer") s.offer = sdp;
    const data = await this.deps.seal(this.context(s, role, this.deps.me, s.view.peerId), role, sdp);
    if (!this.live(s)) return;
    if (role === "offer") s.sealedOffer = data;
    this.signal(s, role, { data });
    if (role === "answer") void this.showCode(s, data);
  }

  private async offer(s: Session) {
    try {
      const pc = await this.connect(s);
      if (pc) await this.describe(s, pc, "offer");
    } catch {
      this.finish(s, "failed");
    }
  }

  /** A call without a code still works: the screen says there is none. */
  private async showCode(s: Session, answer: string) {
    try {
      const code = await this.deps.code(s.view.callId, s.sealedOffer!, answer);
      if (this.live(s)) this.update(s, { code });
    } catch {
      if (this.live(s)) this.update(s, { code: [] });
    }
  }

  private context(s: Session, role: SdpRole, from: string, to: string): CallContext {
    const { conversationId, callId } = s.view;
    return { conversationId, callId, from, to, offer: role === "answer" ? s.offer : undefined };
  }

  private verify(s: Session, role: SdpRole, data: string) {
    return this.deps.open(this.context(s, role, s.view.peerId, this.deps.me), role, data);
  }

  private async answer(s: Session, data: string) {
    let sdp: string;
    try {
      sdp = await this.verify(s, "offer", data);
    } catch {
      return this.finish(s, "failed", UNVERIFIED);
    }
    try {
      if (!this.live(s)) return;
      s.offer = sdp;
      s.sealedOffer = data;
      const pc = await (s.setup ??= this.connect(s));
      if (!pc) return;
      await pc.setRemoteDescription({ type: "offer", sdp: evenVoice(sdp) });
      const slot = pc.getTransceivers().find((t) => t.receiver.track.kind === "video");
      if (slot) {
        slot.direction = "sendrecv";
        s.video = slot.sender;
      }
      await this.describe(s, pc, "answer");
    } catch {
      this.finish(s, "failed");
    }
  }

  private async applyAnswer(s: Session, data: string) {
    let sdp: string;
    try {
      sdp = await this.verify(s, "answer", data);
    } catch {
      return this.finish(s, "failed", UNVERIFIED);
    }
    try {
      if (!this.live(s)) return;
      void this.showCode(s, data);
      await s.pc?.setRemoteDescription({ type: "answer", sdp: evenVoice(sdp) });
    } catch {
      this.finish(s, "failed");
    }
  }
}

/**
 * Resolves when the local description has enough ICE candidates: all of them, or
 * the first relay ones. One relay route is enough to be reached on, and waiting
 * for every one stalls each call on whichever address never answers.
 */
export function gathered(pc: RTCPeerConnection): Promise<void> {
  if (pc.iceGatheringState === "complete") return Promise.resolve();
  return new Promise((resolve) => {
    let settle: ReturnType<typeof setTimeout> | undefined;
    const done = () => {
      clearTimeout(timer);
      clearTimeout(settle);
      pc.removeEventListener("icecandidate", found);
      pc.removeEventListener("icegatheringstatechange", check);
      resolve();
    };
    const check = () => pc.iceGatheringState === "complete" && done();
    const found = (e: RTCPeerConnectionIceEvent) => {
      // Missing from TypeScript's own types; browsers without it wait the longer time.
      const c = e.candidate as (RTCIceCandidate & { relayProtocol?: string }) | null;
      if (c?.type !== "relay") return;
      if (c.relayProtocol !== "udp") return void (settle ??= setTimeout(done, RELAY_SETTLE_MS));
      clearTimeout(settle);
      settle = setTimeout(done, UDP_SETTLE_MS);
    };
    const timer = setTimeout(done, GATHER_TIMEOUT_MS);
    pc.addEventListener("icecandidate", found);
    pc.addEventListener("icegatheringstatechange", check);
  });
}
