// The state of the one voice call this tab can be in. No React and no globals:
// the browser and the network come in through CallDeps.

import type { CallSignal, CallSignalPayload, CallEndReason } from "@/lib/messaging/realtime-types";

import type { CallContext, SdpRole } from "./signature";

export interface IceConfig {
  iceServers: RTCIceServer[];
  relayOnly: boolean;
}

export interface CallDeps {
  me: string;
  /** False when the socket is not connected. */
  send: (signal: CallSignal) => boolean;
  media: () => Promise<MediaStream>;
  peer: (config: RTCConfiguration) => RTCPeerConnection;
  ice: (callId: string) => Promise<IceConfig>;
  seal: (context: CallContext, role: SdpRole, sdp: string) => Promise<string>;
  /** The verified SDP. Throws when it can't be trusted. */
  open: (context: CallContext, role: SdpRole, data: string) => Promise<string>;
  uuid: () => string;
  onChange: (view: CallView | null) => void;
  onRemote: (stream: MediaStream | null) => void;
}

export type CallPhase = "calling" | "ringing" | "incoming" | "connecting" | "active" | "ended";

export interface CallView {
  callId: string;
  conversationId: string;
  peerId: string;
  phase: CallPhase;
  muted: boolean;
  /** When audio connected (ms). */
  since?: number;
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
export const DISCONNECT_GRACE_MS = 15_000;
/** A fallback: the server's own ring timeout (45s) should end it first. */
export const RING_TIMEOUT_MS = 50_000;
const CONNECT_TIMEOUT_MS = 30_000;
const ENDED_SHOWN_MS = 3_000;

interface Session {
  view: CallView;
  stream?: MediaStream;
  /** The offer as signed, which the answer is tied to. */
  offer?: string;
  pc?: RTCPeerConnection;
  callee: boolean;
  /** The other side knows about this call from this tab, so it must be told when it ends. */
  joined: boolean;
  /** The one remote description this call takes has arrived. */
  heard: boolean;
  timer?: ReturnType<typeof setTimeout>;
  drop?: ReturnType<typeof setTimeout>;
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

  private begin(view: Omit<CallView, "muted">): Session {
    if (this.session) this.release(this.session);
    const s: Session = { view: { ...view, muted: false }, callee: view.phase === "incoming", joined: false, heard: false };
    this.session = s;
    this.deps.onChange(s.view);
    return s;
  }

  private release(s: Session) {
    clearTimeout(s.timer);
    clearTimeout(s.drop);
    s.stream?.getTracks().forEach((t) => t.stop());
    s.stream = undefined;
    if (s.pc) {
      s.pc.onconnectionstatechange = null;
      s.pc.ontrack = null;
      s.pc.close();
      s.pc = undefined;
      this.deps.onRemote(null);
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

  async start(conversationId: string, peerId: string): Promise<void> {
    if (this.busy) return;
    const s = this.begin({ callId: this.deps.uuid(), conversationId, peerId, phase: "calling" });
    if (!(await this.takeMic(s))) return;
    if (!this.signal(s, "invite")) return this.close(s, "You’re offline");
    s.joined = true;
    this.update(s, { phase: "ringing" });
    this.after(s, RING_TIMEOUT_MS, "unanswered");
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
      } else if (phase === "ringing") {
        this.update(s, { phase: "connecting" });
        this.after(s, CONNECT_TIMEOUT_MS, "failed");
        void this.offer(s);
      }
      return;
    }
    if (mine || !p.data || phase !== "connecting" || !s.joined || s.heard) return;
    // A callee takes one offer (it has no connection yet), a caller one answer.
    if (p.kind === "offer" && !s.pc) {
      s.heard = true;
      void this.answer(s, p.data);
    } else if (p.kind === "answer" && s.pc) {
      s.heard = true;
      void this.applyAnswer(s, p.data);
    }
  }

  private async connect(s: Session): Promise<RTCPeerConnection | null> {
    const { iceServers, relayOnly } = await this.deps.ice(s.view.callId);
    if (!this.live(s) || !s.stream) return null;
    const pc = this.deps.peer({ iceServers, iceTransportPolicy: relayOnly ? "relay" : "all" });
    s.pc = pc;
    for (const track of s.stream.getTracks()) pc.addTrack(track, s.stream);
    pc.ontrack = (e) => this.deps.onRemote(e.streams[0] ?? null);
    pc.onconnectionstatechange = () => {
      if (!this.live(s)) return;
      const state = pc.connectionState;
      if (state === "failed") return this.finish(s, "failed");
      if (state === "disconnected") {
        s.drop ??= setTimeout(() => this.finish(s, "failed"), DISCONNECT_GRACE_MS);
        return;
      }
      clearTimeout(s.drop);
      s.drop = undefined;
      if (state === "connected") {
        clearTimeout(s.timer);
        this.update(s, { phase: "active", since: s.view.since ?? Date.now() });
      }
    };
    return pc;
  }

  /** Sets the local description and sends it, signed, with its candidates in it. */
  private async describe(s: Session, pc: RTCPeerConnection, role: SdpRole) {
    await pc.setLocalDescription(role === "offer" ? await pc.createOffer() : await pc.createAnswer());
    await gathered(pc);
    if (!this.live(s)) return;
    const sdp = pc.localDescription?.sdp ?? "";
    if (role === "offer") s.offer = sdp;
    const data = await this.deps.seal(this.context(s, role, this.deps.me, s.view.peerId), role, sdp);
    if (this.live(s)) this.signal(s, role, { data });
  }

  private async offer(s: Session) {
    try {
      const pc = await this.connect(s);
      if (pc) await this.describe(s, pc, "offer");
    } catch {
      this.finish(s, "failed");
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
      const pc = await this.connect(s);
      if (!pc) return;
      await pc.setRemoteDescription({ type: "offer", sdp });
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
      if (this.live(s)) await s.pc?.setRemoteDescription({ type: "answer", sdp });
    } catch {
      this.finish(s, "failed");
    }
  }
}

/** Resolves when every ICE candidate is in the local description, or after a while. */
function gathered(pc: RTCPeerConnection): Promise<void> {
  if (pc.iceGatheringState === "complete") return Promise.resolve();
  return new Promise((resolve) => {
    const done = () => {
      clearTimeout(timer);
      pc.removeEventListener("icegatheringstatechange", check);
      resolve();
    };
    const check = () => pc.iceGatheringState === "complete" && done();
    const timer = setTimeout(done, GATHER_TIMEOUT_MS);
    pc.addEventListener("icegatheringstatechange", check);
  });
}
