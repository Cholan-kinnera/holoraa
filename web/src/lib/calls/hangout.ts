// The one hangout this tab can be in (ADR 0017): a direct connection to each of
// up to three others. No React and no globals, like call.ts.

import type { HangoutEndReason, HangoutPerson, HangoutSignal, HangoutSignalPayload } from "@/lib/messaging/realtime-types";

import { gathered, type Facing, type IceConfig, type VideoKind } from "./call";
import { evenVoice } from "./privacy";
import type { CallContext, SdpRole } from "./signature";

/** Video per stream, by how many are inside. The server counts on these. */
const MAX_BITRATE: Record<number, number> = { 2: 2_500_000, 3: 1_500_000, 4: 1_000_000 };
export const JOIN_TIMEOUT_MS = 15_000;
export const PEER_TIMEOUT_MS = 30_000;
const DISCONNECT_GRACE_MS = 10_000;
const MAX_REJOINS = 2;
/** A connection this old earns the rejoins back. */
export const STABLE_MS = 60_000;
/** The server holds a place for 30 seconds; a little more covers a deploy. */
export const OFFLINE_LIMIT_MS = 45_000;
/** A gap this long between ticks means the device slept. Hidden tabs tick late, but not this late. */
export const SLEEP_LIMIT_MS = 90_000;
const TICK_MS = 5_000;
const LOST = "You were disconnected. Join again";

const END_TEXT: Record<HangoutEndReason, string> = {
  full: "The hangout is full",
  busy: "You’re already in a call or hangout",
  limit: "Hangout limit reached. Try again later",
  unavailable: "You can’t join this hangout",
  elsewhere: "You joined on another device",
  hangup: "You’ve been in for an hour. Join again to carry on",
};

export interface HangoutDeps {
  me: string;
  send: (signal: HangoutSignal) => boolean;
  media: () => Promise<MediaStream>;
  camera: (facing: Facing) => Promise<MediaStreamTrack>;
  screen: () => Promise<MediaStreamTrack>;
  peer: (config: RTCConfiguration) => RTCPeerConnection;
  ice: (joinId: string) => Promise<IceConfig>;
  seal: (context: CallContext, role: SdpRole, sdp: string) => Promise<string>;
  /** The verified SDP. Throws unless this person is in the group and signed it. */
  open: (context: CallContext, role: SdpRole, data: string) => Promise<string>;
  /** Whether the signed member list has this person. */
  listed: (groupId: string, userId: string) => Promise<boolean>;
  uuid: () => string;
  onChange: (view: HangoutView | null) => void;
}

export interface HangoutPeer extends HangoutPerson {
  state: "connecting" | "connected" | "failed" | "unverified";
  /** What they say they are showing. */
  receiving: VideoKind;
  audio: MediaStream | null;
  video: MediaStreamTrack | null;
}

export interface HangoutView {
  groupId: string;
  joinId: string;
  phase: "joining" | "in" | "ended";
  muted: boolean;
  sending: VideoKind;
  facing: Facing;
  /** My camera or screen. */
  local: MediaStreamTrack | null;
  peers: HangoutPeer[];
  /** A problem that doesn't end it. */
  notice?: string;
  /** Why it ended. */
  message?: string;
}

interface Link {
  view: HangoutPeer;
  /** I joined later, so I send the offer. */
  offering: boolean;
  pc?: RTCPeerConnection;
  video?: RTCRtpSender;
  channel?: RTCDataChannel;
  offer?: string;
  /** The one description this connection takes has arrived. */
  heard: boolean;
  timer?: ReturnType<typeof setTimeout>;
  drop?: ReturnType<typeof setTimeout>;
}

interface Session {
  view: Omit<HangoutView, "peers">;
  stream?: MediaStream;
  links: Map<string, Link>; // by joinId
  ice?: Promise<IceConfig>;
  rejoins: number;
  videoRequest: number;
  timer?: ReturnType<typeof setTimeout>;
  tick?: ReturnType<typeof setInterval>;
  /** Wall-clock times: when this page last ran, and when the socket dropped. */
  seen: number;
  offlineAt?: number;
}

export class HangoutController {
  private session: Session | null = null;

  constructor(private readonly deps: HangoutDeps) {}

  get busy() {
    return !!this.session && this.session.view.phase !== "ended";
  }

  private live(s: Session) {
    return this.session === s && s.view.phase !== "ended";
  }

  /**
   * Whether this connection is still one of the hangout's. Refusing is final, so
   * a setup already under way stops at its next step.
   */
  private has(s: Session, l: Link) {
    return this.live(s) && s.links.get(l.view.joinId) === l && l.view.state !== "unverified";
  }

  private emit(s: Session) {
    if (this.session === s) this.deps.onChange({ ...s.view, peers: [...s.links.values()].map((l) => l.view) });
  }

  private update(s: Session, change: Partial<Session["view"]>) {
    s.view = { ...s.view, ...change };
    this.emit(s);
  }

  private updatePeer(s: Session, l: Link, change: Partial<HangoutPeer>) {
    l.view = { ...l.view, ...change };
    this.emit(s);
  }

  private send(s: Session, kind: HangoutSignal["kind"], extra: Partial<HangoutSignal> = {}) {
    return this.deps.send({ conversationId: s.view.groupId, joinId: s.view.joinId, kind, ...extra });
  }

  async join(groupId: string, options: { muted?: boolean; camera?: boolean } = {}): Promise<void> {
    if (this.busy) return;
    if (this.session) clearTimeout(this.session.timer);
    const s: Session = {
      view: { groupId, joinId: this.deps.uuid(), phase: "joining", muted: !!options.muted, sending: "off", facing: "user", local: null },
      links: new Map(),
      rejoins: 0,
      videoRequest: 0,
      seen: Date.now(),
    };
    s.tick = setInterval(() => {
      // Never carry on by itself hours later with the microphone open.
      if (Date.now() - s.seen > SLEEP_LIMIT_MS) return this.finish(s, LOST);
      s.seen = Date.now();
    }, TICK_MS);
    this.session = s;
    this.emit(s);
    try {
      const stream = await this.deps.media();
      if (!this.live(s)) return stream.getTracks().forEach((t) => t.stop());
      s.stream = stream;
      stream.getAudioTracks().forEach((t) => (t.enabled = !s.view.muted));
    } catch {
      return this.close(s, "Allow the microphone to join");
    }
    if (options.camera) await this.show("camera");
    if (!this.live(s)) return;
    if (!this.send(s, "join")) return this.close(s, "You’re offline");
    s.timer = setTimeout(() => this.finish(s, "Couldn’t join the hangout"), JOIN_TIMEOUT_MS);
  }

  leave() {
    const s = this.session;
    if (s) this.finish(s);
  }

  private finish(s: Session, message?: string) {
    if (!this.live(s)) return;
    this.send(s, "leave");
    this.close(s, message);
  }

  /** Stops everything. No message closes the screen at once. */
  private close(s: Session, message?: string) {
    if (!this.live(s)) return;
    clearTimeout(s.timer);
    clearInterval(s.tick);
    for (const l of s.links.values()) this.drop(l);
    s.links.clear();
    s.stream?.getTracks().forEach((t) => t.stop());
    s.view.local?.stop();
    this.update(s, { phase: "ended", local: null, sending: "off", message });
    const clear = () => {
      if (this.session !== s) return;
      this.session = null;
      this.deps.onChange(null);
    };
    if (message) s.timer = setTimeout(clear, 4_000);
    else clear();
  }

  private drop(l: Link) {
    clearTimeout(l.timer);
    clearTimeout(l.drop);
    if (l.channel) l.channel.onmessage = l.channel.onopen = null;
    if (l.pc) {
      l.pc.onconnectionstatechange = null;
      l.pc.ontrack = null;
      l.pc.close();
    }
  }

  dispose() {
    this.leave();
    if (this.session) clearTimeout(this.session.timer);
    this.session = null;
    this.deps.onChange(null);
  }

  /** The socket dropped. The connections to people carry on meanwhile. */
  offline() {
    const s = this.session;
    if (s && this.live(s)) s.offlineAt ??= Date.now();
  }

  /** The socket is back: ask for my place again, unless it has surely gone. */
  reconnected() {
    const s = this.session;
    if (!s || !this.live(s) || !s.stream) return;
    const now = Date.now();
    if ((s.offlineAt !== undefined && now - s.offlineAt > OFFLINE_LIMIT_MS) || now - s.seen > SLEEP_LIMIT_MS) {
      return this.finish(s, LOST);
    }
    s.offlineAt = undefined;
    this.send(s, "join");
  }

  /** Who is inside, in the order they joined. */
  roster(groupId: string, people: HangoutPerson[]) {
    const s = this.session;
    if (!s || !this.live(s) || s.view.groupId !== groupId) return;
    const mine = people.findIndex((p) => p.joinId === s.view.joinId);
    if (mine < 0) return;
    clearTimeout(s.timer);
    s.view = { ...s.view, phase: "in" };
    const offering = new Map(people.flatMap((p, i) => (i === mine ? [] : [[p.joinId, i < mine] as const])));
    for (const [joinId, l] of s.links) {
      // Gone, or the order changed after a reconnect: start that one again.
      if (offering.get(joinId) === l.offering) continue;
      this.drop(l);
      s.links.delete(joinId);
    }
    for (const person of people) {
      const first = offering.get(person.joinId);
      if (first === undefined || s.links.has(person.joinId)) continue;
      const l: Link = {
        view: { userId: person.userId, joinId: person.joinId, state: "connecting", receiving: "off", audio: null, video: null },
        offering: first,
        heard: false,
      };
      s.links.set(person.joinId, l);
      l.timer = setTimeout(() => this.failed(s, l), PEER_TIMEOUT_MS);
      if (first) void this.offer(s, l);
    }
    this.emit(s);
    for (const l of s.links.values()) void this.attach(s, l);
  }

  /**
   * A connection that won't come up, or dropped. Whoever offered joins afresh,
   * which starts every pair over; the other side waits for that.
   */
  private failed(s: Session, l: Link) {
    if (!this.has(s, l) || l.view.state === "unverified") return;
    // One pair that never worked isn't worth cutting the ones that do.
    const othersWork = l.view.state === "connecting" && [...s.links.values()].some((o) => o !== l && o.view.state === "connected");
    if (!l.offering || othersWork || s.rejoins >= MAX_REJOINS) return this.updatePeer(s, l, { state: "failed" });
    s.rejoins++;
    for (const other of s.links.values()) this.drop(other);
    s.links.clear();
    s.ice = undefined;
    this.update(s, { joinId: this.deps.uuid(), phase: "joining" });
    // Offline right now: reconnected() asks again.
    const sent = this.send(s, "join");
    s.timer = setTimeout(() => this.finish(s, "Couldn’t reconnect"), sent ? JOIN_TIMEOUT_MS : OFFLINE_LIMIT_MS);
  }

  private refuse(s: Session, l: Link) {
    if (!this.has(s, l)) return;
    this.drop(l);
    this.updatePeer(s, l, { state: "unverified", audio: null, video: null });
  }

  private async connect(s: Session, l: Link): Promise<RTCPeerConnection | null> {
    // Asked once per join, when there is first someone to reach.
    if (!s.ice) {
      const asked = this.deps.ice(s.view.joinId);
      s.ice = asked;
      // A failure is not kept, or nobody new could ever be reached.
      asked.catch(() => {
        if (s.ice === asked) s.ice = undefined;
      });
    }
    const { iceServers, relayOnly } = await s.ice;
    if (!this.has(s, l) || !s.stream) return null;
    const pc = this.deps.peer({ iceServers, iceTransportPolicy: relayOnly ? "relay" : "all", bundlePolicy: "max-bundle" });
    l.pc = pc;
    for (const track of s.stream.getTracks()) pc.addTrack(track, s.stream);
    if (l.offering) l.video = pc.addTransceiver("video", { direction: "sendrecv", streams: [s.stream] }).sender;
    const channel = pc.createDataChannel("state", { negotiated: true, id: 0 });
    l.channel = channel;
    channel.onopen = () => this.announce(s, l);
    channel.onmessage = (e) => {
      const kind: unknown = e.data;
      if (this.has(s, l) && (kind === "off" || kind === "camera" || kind === "screen")) this.updatePeer(s, l, { receiving: kind });
    };
    pc.ontrack = (e) => {
      if (!this.has(s, l)) return;
      if (e.track.kind === "video") this.updatePeer(s, l, { video: e.track });
      else this.updatePeer(s, l, { audio: e.streams[0] ?? null });
    };
    pc.onconnectionstatechange = () => {
      if (!this.has(s, l)) return;
      const state = pc.connectionState;
      if (state === "failed") return this.failed(s, l);
      if (state === "disconnected") return void (l.drop ??= setTimeout(() => this.failed(s, l), DISCONNECT_GRACE_MS));
      clearTimeout(l.drop);
      l.drop = undefined;
      if (state === "connected") {
        clearTimeout(l.timer);
        l.timer = setTimeout(() => (s.rejoins = 0), STABLE_MS);
        this.updatePeer(s, l, { state: "connected" });
      }
    };
    return pc;
  }

  private context(s: Session, l: Link, role: SdpRole, from: string, to: string): CallContext {
    const [offerer, answerer] = l.offering ? [s.view.joinId, l.view.joinId] : [l.view.joinId, s.view.joinId];
    // Both join IDs, so a description can't be replayed into another visit.
    return { conversationId: s.view.groupId, callId: `${offerer}/${answerer}`, from, to, offer: role === "answer" ? l.offer : undefined };
  }

  private async describe(s: Session, l: Link, pc: RTCPeerConnection, role: SdpRole) {
    await pc.setLocalDescription(role === "offer" ? await pc.createOffer() : await pc.createAnswer());
    await gathered(pc);
    if (!this.has(s, l)) return;
    const sdp = pc.localDescription?.sdp ?? "";
    if (role === "offer") l.offer = sdp;
    const data = await this.deps.seal(this.context(s, l, role, this.deps.me, l.view.userId), role, sdp);
    if (this.has(s, l)) this.send(s, role, { toUserId: l.view.userId, data });
  }

  private async offer(s: Session, l: Link) {
    try {
      // Nothing is sent to someone the signed list doesn't have.
      if (!(await this.deps.listed(s.view.groupId, l.view.userId))) return this.refuse(s, l);
      const pc = await this.connect(s, l);
      if (!pc) return;
      await this.attach(s, l); // a camera turned on before the connection existed
      await this.describe(s, l, pc, "offer");
    } catch {
      if (this.has(s, l)) this.updatePeer(s, l, { state: "failed" });
    }
  }

  receive(p: HangoutSignalPayload) {
    const s = this.session;
    if (!s || !this.live(s) || p.conversationId !== s.view.groupId || p.joinId !== s.view.joinId) return;
    if (p.kind === "end") return this.close(s, END_TEXT[p.reason ?? "unavailable"]);
    const l = p.fromJoinId ? s.links.get(p.fromJoinId) : undefined;
    if (!l || l.view.userId !== p.fromUserId || !p.data || l.heard) return;
    // Whoever joined later offers; the other answers.
    if (p.kind === "offer" && !l.offering) {
      l.heard = true;
      void this.answer(s, l, p.data);
    } else if (p.kind === "answer" && l.offering && l.pc) {
      l.heard = true;
      void this.applyAnswer(s, l, p.data);
    }
  }

  /** Drops anyone the signed list no longer has, whatever the server says. */
  recheck(groupId: string) {
    const s = this.session;
    if (!s || !this.live(s) || s.view.groupId !== groupId) return;
    for (const l of s.links.values()) {
      // A failed check is not a "no": the next change asks again.
      this.deps.listed(groupId, l.view.userId).then(
        (ok) => void (ok || this.refuse(s, l)),
        () => {},
      );
    }
  }

  private async answer(s: Session, l: Link, data: string) {
    let sdp: string;
    try {
      // Asked first, so a network error isn't taken for a bad signature.
      if (!(await this.deps.listed(s.view.groupId, l.view.userId))) return this.refuse(s, l);
    } catch {
      if (this.has(s, l)) this.updatePeer(s, l, { state: "failed" });
      return;
    }
    try {
      sdp = await this.deps.open(this.context(s, l, "offer", l.view.userId, this.deps.me), "offer", data);
    } catch {
      return this.refuse(s, l);
    }
    try {
      if (!this.has(s, l)) return;
      l.offer = sdp;
      const pc = await this.connect(s, l);
      if (!pc) return;
      await pc.setRemoteDescription({ type: "offer", sdp: evenVoice(sdp) });
      const slot = pc.getTransceivers().find((t) => t.receiver.track.kind === "video");
      if (slot) {
        slot.direction = "sendrecv";
        l.video = slot.sender;
        await this.attach(s, l);
      }
      await this.describe(s, l, pc, "answer");
    } catch {
      if (this.has(s, l)) this.updatePeer(s, l, { state: "failed" });
    }
  }

  private async applyAnswer(s: Session, l: Link, data: string) {
    let sdp: string;
    try {
      sdp = await this.deps.open(this.context(s, l, "answer", l.view.userId, this.deps.me), "answer", data);
    } catch {
      return this.refuse(s, l);
    }
    try {
      if (this.has(s, l)) await l.pc?.setRemoteDescription({ type: "answer", sdp: evenVoice(sdp) });
    } catch {
      if (this.has(s, l)) this.updatePeer(s, l, { state: "failed" });
    }
  }

  private announce(s: Session, l: Link) {
    if (l.channel?.readyState === "open") l.channel.send(s.view.sending);
  }

  /** Puts what I am showing into one connection, capped first. */
  private async attach(s: Session, l: Link) {
    const sender = l.video;
    if (!sender || !this.has(s, l)) return;
    const { local: track, sending } = s.view;
    try {
      if (track) {
        const params = sender.getParameters();
        if (!params.encodings.length) throw new Error("no way to cap this video");
        const cap = MAX_BITRATE[s.links.size + 1] ?? MAX_BITRATE[4]!;
        for (const encoding of params.encodings) encoding.maxBitrate = cap;
        params.degradationPreference = sending === "screen" ? "maintain-resolution" : "balanced";
        await sender.setParameters(params);
      }
      if (s.view.local !== track || !this.has(s, l)) return;
      await sender.replaceTrack(track);
      this.announce(s, l);
    } catch {
      // Better no picture for this one than an uncapped one.
      await sender.replaceTrack(null).catch(() => {});
    }
  }

  toggleMute() {
    const s = this.session;
    if (!s || !this.live(s)) return;
    const muted = !s.view.muted;
    s.stream?.getAudioTracks().forEach((t) => (t.enabled = !muted));
    this.update(s, { muted });
  }

  async show(kind: VideoKind, facing?: Facing): Promise<void> {
    const s = this.session;
    if (!s || !this.live(s)) return;
    if (kind === "screen" && [...s.links.values()].some((l) => l.view.receiving === "screen")) {
      return this.update(s, { notice: "Someone is already sharing their screen" });
    }
    const side = facing ?? s.view.facing;
    const request = ++s.videoRequest;
    let track: MediaStreamTrack | null = null;
    if (kind !== "off") {
      try {
        // Flipping: phones give one camera at a time, so let the old one go first.
        if (kind === "camera" && s.view.sending === "camera") s.view.local?.stop();
        track = await (kind === "camera" ? this.deps.camera(side) : this.deps.screen());
      } catch {
        // Closing the screen picker is a choice, not a problem.
        if (!this.live(s) || s.videoRequest !== request || kind === "screen") return;
        await this.show("off");
        return this.update(s, { notice: "Camera unavailable" });
      }
      // A later tap or leaving wins over a slow prompt.
      if (!this.live(s) || s.videoRequest !== request) return track.stop();
      // The browser's own "Stop sharing" bar.
      track.onended = () => void (s.view.local === track && this.show("off"));
    }
    if (s.view.local !== track) s.view.local?.stop();
    this.update(s, { local: track, sending: kind, facing: side, notice: undefined });
    for (const l of s.links.values()) {
      await this.attach(s, l);
      this.announce(s, l);
    }
  }
}
