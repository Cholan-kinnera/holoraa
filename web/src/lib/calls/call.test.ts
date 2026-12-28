import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { CallSignal, CallSignalPayload } from "@/lib/messaging/realtime-types";

import { CallController, DISCONNECT_GRACE_MS, GATHER_TIMEOUT_MS, QUALITY_CHECK_MS, RELAY_SETTLE_MS, type CallDeps, type CallView } from "./call";

function fakes() {
  const track = { enabled: true, stop: vi.fn() };
  const stream = { getTracks: () => [track], getAudioTracks: () => [track] } as unknown as MediaStream;
  const sender = {
    replaceTrack: vi.fn(async () => {}),
    getParameters: () => ({ encodings: [{} as { maxBitrate?: number }] }),
    setParameters: vi.fn(async (p: { encodings: { maxBitrate?: number }[] }) => void p),
  };
  const channel = {
    readyState: "open",
    send: vi.fn(),
    onopen: null as (() => void) | null,
    onmessage: null as ((e: { data: unknown }) => void) | null,
  };
  const videoTrack = { readyState: "live", stop: vi.fn(), onended: null as (() => void) | null };
  const pc = {
    connectionState: "new",
    iceGatheringState: "complete",
    localDescription: null as { sdp: string } | null,
    onconnectionstatechange: null as (() => void) | null,
    addTrack: vi.fn(),
    addTransceiver: vi.fn(() => ({ sender })),
    getTransceivers: () => [{ sender, receiver: { track: { kind: "video" } }, direction: "recvonly" }],
    createDataChannel: vi.fn(() => channel),
    createOffer: async () => ({ type: "offer", sdp: "o" }),
    createAnswer: async () => ({ type: "answer", sdp: "a" }),
    setLocalDescription: async (d: { sdp: string }) => void (pc.localDescription = d),
    setRemoteDescription: vi.fn(async () => {}),
    addEventListener: vi.fn((name: string, on: (e: object) => void) => {
      if (name === "icecandidate") pc.found = on;
    }),
    found: (() => {}) as (e: object) => void,
    removeEventListener: vi.fn(),
    getStats: vi.fn(async () => new Map<string, object>()),
    close: vi.fn(),
  };
  const sent: CallSignal[] = [];
  let view: CallView | null = null;
  const deps = {
    me: "me",
    send: vi.fn((s: CallSignal) => sent.push(s) > 0),
    media: vi.fn(async () => stream),
    camera: vi.fn(async () => videoTrack as unknown as MediaStreamTrack),
    screen: vi.fn(async () => videoTrack as unknown as MediaStreamTrack),
    onRemoteVideo: vi.fn(),
    onLocalVideo: vi.fn(),
    peer: vi.fn((config: RTCConfiguration) => (void config, pc as unknown as RTCPeerConnection)),
    ice: vi.fn(async () => ({ iceServers: [], relayOnly: true })),
    seal: vi.fn(async (_context: unknown, role: string, sdp: string) => `${role}:${sdp}`),
    open: vi.fn(async () => "sdp"),
    code: vi.fn(async (_callId: string, offer: string, answer: string) => [{ emoji: offer, name: answer }]),
    uuid: () => "call-1",
    onChange: (v: CallView | null) => void (view = v),
    onRemote: vi.fn(),
  } satisfies CallDeps;
  const calls = new CallController(deps);
  const from = (fromUserId: string, kind: CallSignal["kind"], extra: Partial<CallSignalPayload> = {}) =>
    calls.receive({ conversationId: "conv", callId: "call-1", fromUserId, kind, ...extra });
  const state = (s: string) => {
    pc.connectionState = s;
    pc.onconnectionstatechange?.();
  };
  return { calls, deps, pc, stream, track, sender, channel, videoTrack, sent, from, state, view: () => view };
}

const tick = () => vi.advanceTimersByTimeAsync(0);
const kinds = (sent: CallSignal[]) => sent.map((s) => (s.reason ? `${s.kind}:${s.reason}` : s.kind));

describe("CallController", () => {
  beforeEach(() => void vi.useFakeTimers());
  afterEach(() => void vi.useRealTimers());

  it("makes the check code from both descriptions as they were sent, on both sides", async () => {
    const caller = fakes();
    await caller.calls.start("conv", "peer");
    caller.from("peer", "accept");
    await tick();
    expect(caller.view()?.code).toBeUndefined();
    caller.from("peer", "answer", { data: "answer:a" });
    await tick();
    const callee = fakes();
    callee.from("peer", "invite");
    await callee.calls.accept();
    callee.from("peer", "offer", { data: "offer:o" });
    await tick();
    for (const f of [caller, callee]) expect(f.view()?.code).toEqual([{ emoji: "offer:o", name: "answer:a" }]);
  });

  it("shows no code for a description it can't verify", async () => {
    const f = fakes();
    f.deps.open.mockRejectedValue(new Error("not verified"));
    await f.calls.start("conv", "peer");
    f.from("peer", "accept");
    await tick();
    f.from("peer", "answer", { data: "x" });
    await tick();
    expect(f.deps.code).not.toHaveBeenCalled();
  });

  it("warns while the connection is weak and stops when the call ends", async () => {
    const f = fakes();
    await f.calls.start("conv", "peer");
    f.from("peer", "accept");
    await tick();
    f.from("peer", "answer", { data: "x" });
    await tick();
    f.state("connected");
    const report = (packetsReceived: number, packetsLost: number, currentRoundTripTime = 0.1) =>
      f.pc.getStats.mockResolvedValue(
        new Map<string, object>([
          ["a", { type: "inbound-rtp", kind: "audio", packetsReceived, packetsLost }],
          ["p", { type: "candidate-pair", nominated: true, currentRoundTripTime }],
        ]),
      );
    const check = () => vi.advanceTimersByTimeAsync(QUALITY_CHECK_MS);
    report(200, 60); // from before this look: only a baseline
    await check();
    expect(f.view()?.weak).toBe(false);
    report(350, 110); // a quarter lost since the last look
    await check();
    expect(f.view()?.weak).toBe(true);
    report(550, 110); // old losses don't count again
    await check();
    expect(f.view()?.weak).toBe(false);
    report(750, 110, 0.9);
    await check();
    expect(f.view()?.weak).toBe(true);
    f.state("disconnected");
    f.state("connected");
    expect(f.view()?.weak).toBe(false);
    f.calls.hangUp();
    const looks = f.pc.getStats.mock.calls.length;
    await check();
    expect(f.pc.getStats.mock.calls.length).toBe(looks);
  });

  it("calls, offers over the relay, takes the answer, connects and hangs up", async () => {
    const f = fakes();
    await f.calls.start("conv", "peer");
    expect(f.view()?.phase).toBe("ringing");
    f.from("peer", "accept");
    await tick();
    expect(f.sent[1]).toMatchObject({ kind: "offer", data: "offer:o" });
    expect(f.deps.peer).toHaveBeenCalledWith({ iceServers: [], iceTransportPolicy: "relay", bundlePolicy: "max-bundle" });
    f.from("peer", "answer", { data: "x" });
    await tick();
    expect(f.pc.setRemoteDescription).toHaveBeenCalledWith({ type: "answer", sdp: "sdp" });
    f.state("connected");
    expect(f.view()).toMatchObject({ phase: "active", since: expect.any(Number) });
    f.calls.toggleMute();
    expect(f.track.enabled).toBe(false);
    f.calls.hangUp();
    expect(kinds(f.sent)).toEqual(["invite", "offer", "end:hangup"]);
    expect(f.track.stop).toHaveBeenCalled();
    expect(f.pc.close).toHaveBeenCalled();
    expect(f.view()).toBeNull();
  });

  it("answers an offer only after accepting", async () => {
    const f = fakes();
    f.from("peer", "invite");
    expect(f.view()?.phase).toBe("incoming");
    expect(f.deps.media).not.toHaveBeenCalled();
    f.from("peer", "offer", { data: "early" });
    await f.calls.accept();
    f.from("me", "accept");
    f.from("peer", "offer", { data: "x" });
    f.from("peer", "offer", { data: "x" });
    await tick();
    expect(f.deps.open).toHaveBeenCalledTimes(1);
    expect(f.deps.open).toHaveBeenCalledWith({ conversationId: "conv", callId: "call-1", from: "peer", to: "me" }, "offer", "x");
    expect(f.deps.seal).toHaveBeenCalledWith({ conversationId: "conv", callId: "call-1", from: "me", to: "peer", offer: "sdp" }, "answer", "a");
    expect(kinds(f.sent)).toEqual(["accept", "answer"]);
  });

  it("stops quietly when another device was first to accept", async () => {
    const f = fakes();
    f.from("peer", "invite");
    await f.calls.accept();
    f.from("me", "end", { reason: "elsewhere" });
    expect(f.view()).toBeNull();
    expect(kinds(f.sent)).toEqual(["accept"]);
    expect(f.track.stop).toHaveBeenCalled();
  });

  it("keeps an answered call going past the ring timeout", async () => {
    const f = fakes();
    f.from("peer", "invite");
    await f.calls.accept();
    f.from("peer", "offer", { data: "x" });
    await tick();
    f.state("connected");
    await vi.advanceTimersByTimeAsync(120_000);
    expect(f.view()?.phase).toBe("active");
    expect(kinds(f.sent)).toEqual(["accept", "answer"]);
  });

  it("stops a ringing call when the socket drops, and rings again on a repeat invite", async () => {
    const f = fakes();
    f.from("peer", "invite");
    f.calls.offline();
    expect(f.view()).toBeNull();
    f.from("peer", "invite");
    expect(f.view()?.phase).toBe("incoming");

    const g = fakes();
    await g.calls.start("conv", "peer");
    g.calls.offline();
    expect(g.view()).toMatchObject({ phase: "ended", message: "You’re offline" });
    expect(g.track.stop).toHaveBeenCalled();
  });

  it("a video call turns on the caller's camera once, when connected", async () => {
    const f = fakes();
    await f.calls.start("conv", "peer", true);
    expect(f.view()).toMatchObject({ phase: "ringing", preview: true, sending: "off" }); // only I see it
    f.from("peer", "accept");
    await tick();
    expect(f.sender.replaceTrack).not.toHaveBeenCalled();
    f.state("connected");
    await tick();
    expect(f.view()?.sending).toBe("camera");
    expect(f.sender.setParameters).toHaveBeenLastCalledWith({ encodings: [{ maxBitrate: 2_500_000 }], degradationPreference: "balanced" });
    await f.calls.show("off");
    f.state("disconnected");
    f.state("connected");
    await tick();
    expect(f.view()?.sending).toBe("off");
    expect(f.deps.camera).toHaveBeenCalledTimes(1);
  });

  it("a camera turned off while ringing stays off, and one still on stops with the call", async () => {
    const f = fakes();
    await f.calls.start("conv", "peer", true);
    await f.calls.show("off");
    expect(f.videoTrack.stop).toHaveBeenCalled();
    f.from("peer", "accept");
    await tick();
    f.state("connected");
    await tick();
    expect(f.view()).toMatchObject({ sending: "off", preview: false });
    expect(f.sender.replaceTrack).not.toHaveBeenCalled();

    const g = fakes();
    await g.calls.start("conv", "peer", true);
    g.calls.hangUp();
    expect(g.videoTrack.stop).toHaveBeenCalled();
    expect(g.deps.onLocalVideo).toHaveBeenLastCalledWith(null);
  });

  it("holds on to one camera when it is tapped while the microphone is asked for", async () => {
    const setup = () => {
      const f = fakes();
      const tracks: { readyState: string; stop: ReturnType<typeof vi.fn> }[] = [];
      f.deps.camera.mockImplementation(async () => {
        const t = { readyState: "live", stop: vi.fn(), onended: null };
        tracks.push(t);
        return t as unknown as MediaStreamTrack;
      });
      let allow = () => {};
      f.deps.media.mockImplementationOnce(() => new Promise((resolve) => (allow = () => resolve(f.stream))));
      const started = f.calls.start("conv", "peer", true);
      return { f, tracks, mic: async () => (allow(), await started) };
    };
    const on = setup();
    await on.f.calls.show("camera");
    await on.mic();
    on.f.calls.hangUp();
    expect(on.tracks.length).toBeGreaterThan(0);
    for (const t of on.tracks) expect(t.stop).toHaveBeenCalled();

    const off = setup();
    await off.f.calls.show("camera");
    await off.f.calls.show("off");
    await off.mic();
    expect(off.f.view()).toMatchObject({ phase: "ringing", preview: false });
    expect(off.tracks).toHaveLength(1);
  });

  it("asks for the camera again when it was lost while ringing", async () => {
    const f = fakes();
    await f.calls.start("conv", "peer", true);
    f.from("peer", "accept");
    await tick();
    f.videoTrack.readyState = "ended";
    f.state("connected");
    await tick();
    expect(f.deps.camera).toHaveBeenCalledTimes(2);
  });

  it("the callee gets its connection ready once, before the offer", async () => {
    const f = fakes();
    f.from("peer", "invite");
    await f.calls.accept();
    expect(f.deps.ice).not.toHaveBeenCalled(); // the server gives relays only after it took the answer
    f.from("me", "accept");
    await tick();
    expect(f.deps.peer).toHaveBeenCalledTimes(1);
    f.from("peer", "offer", { data: "x" });
    await tick();
    expect(f.deps.ice).toHaveBeenCalledTimes(1);
    expect(kinds(f.sent)).toEqual(["accept", "answer"]);
  });

  it("turns the camera and screen share on only when connected, capped, and off again", async () => {
    const f = fakes();
    f.from("peer", "invite");
    await f.calls.accept();
    await f.calls.show("camera");
    expect(f.deps.camera).not.toHaveBeenCalled();
    f.from("peer", "offer", { data: "x" });
    await tick();
    f.state("connected");

    await f.calls.show("camera");
    expect(f.sender.replaceTrack).toHaveBeenLastCalledWith(f.videoTrack);
    expect(f.sender.setParameters).toHaveBeenLastCalledWith({ encodings: [{ maxBitrate: 2_500_000 }], degradationPreference: "balanced" });
    expect(f.channel.send).toHaveBeenLastCalledWith("camera");

    await f.calls.show("screen");
    expect(f.view()?.sending).toBe("screen");
    f.videoTrack.onended?.(); // the browser's "Stop sharing"
    await tick();
    expect(f.view()?.sending).toBe("off");
    expect(f.sender.replaceTrack).toHaveBeenLastCalledWith(null);

    f.channel.onmessage?.({ data: "screen" });
    f.channel.onmessage?.({ data: "nonsense" });
    expect(f.view()?.receiving).toBe("screen");

    f.deps.camera.mockRejectedValueOnce(new Error("denied"));
    await f.calls.show("camera");
    expect(f.view()).toMatchObject({ phase: "active", sending: "off", notice: "Camera unavailable" });

    // No way to cap it: nothing is sent.
    f.sender.setParameters.mockRejectedValueOnce(new Error("no"));
    await f.calls.show("camera");
    expect(f.view()).toMatchObject({ sending: "off", notice: "Video isn’t available in this browser" });
    expect(f.sender.replaceTrack).toHaveBeenLastCalledWith(null);

    await f.calls.show("camera");
    f.videoTrack.stop.mockClear();
    f.calls.hangUp();
    expect(f.videoTrack.stop).toHaveBeenCalled();
  });

  it("lets the latest tap win over a slow camera, and stops the track on hang up", async () => {
    const f = fakes();
    f.from("peer", "invite");
    await f.calls.accept();
    f.from("peer", "offer", { data: "x" });
    await tick();
    f.state("connected");

    let allow: (t: MediaStreamTrack) => void = () => {};
    f.deps.camera.mockImplementationOnce(() => new Promise((resolve) => (allow = resolve)));
    const slow = f.calls.show("camera");
    await f.calls.show("off");
    allow(f.videoTrack as unknown as MediaStreamTrack);
    await slow;
    expect(f.view()?.sending).toBe("off");
    expect(f.sender.replaceTrack).not.toHaveBeenCalledWith(f.videoTrack);
    expect(f.videoTrack.stop).toHaveBeenCalled();

    f.videoTrack.stop.mockClear();
    f.sender.replaceTrack.mockImplementationOnce(() => new Promise(() => {})); // never settles
    void f.calls.show("camera");
    await tick();
    f.calls.hangUp();
    expect(f.videoTrack.stop).toHaveBeenCalled();
  });

  it("ends with a plain message when the call can't be verified", async () => {
    const f = fakes();
    f.deps.open.mockRejectedValue(new Error("no"));
    f.from("peer", "invite");
    await f.calls.accept();
    f.from("peer", "offer", { data: "x" });
    await tick();
    expect(f.view()).toMatchObject({ phase: "ended", message: "Couldn’t verify this call" });
    expect(kinds(f.sent)).toEqual(["accept", "end:failed"]);
    expect(f.deps.peer).not.toHaveBeenCalled();
    expect(f.track.stop).toHaveBeenCalled();
  });

  it("declines, and stays quiet when another device answers", async () => {
    const f = fakes();
    f.from("peer", "invite");
    f.calls.decline();
    expect(kinds(f.sent)).toEqual(["end:declined"]);
    expect(f.view()).toBeNull();

    const g = fakes();
    g.from("peer", "invite");
    g.from("me", "accept");
    expect(g.view()).toBeNull();
    expect(g.sent).toEqual([]);
  });

  it("ignores a second call while busy, and calls it does not hold", async () => {
    const f = fakes();
    await f.calls.start("conv", "peer");
    f.from("other", "invite", { callId: "call-2", conversationId: "conv-2" });
    expect(kinds(f.sent)).toEqual(["invite"]);
    f.from("other", "end", { callId: "call-2", reason: "hangup" });
    f.from("stranger", "accept");
    expect(f.view()?.phase).toBe("ringing");
  });

  it("shows why the other side ended", async () => {
    const f = fakes();
    await f.calls.start("conv", "peer");
    f.from("peer", "end", { reason: "limit" });
    expect(f.view()?.message).toBe("Call limit reached. Try again later");
    expect(kinds(f.sent)).toEqual(["invite"]);
    await vi.advanceTimersByTimeAsync(3_000);
    expect(f.view()).toBeNull();
  });

  it("releases the microphone when cancelled during the permission prompt", async () => {
    const f = fakes();
    const started = f.calls.start("conv", "peer");
    f.calls.hangUp();
    await started;
    expect(f.track.stop).toHaveBeenCalled();
    expect(f.sent).toEqual([]);
  });

  it("says the microphone is needed", async () => {
    const f = fakes();
    f.deps.media.mockRejectedValue(new Error("denied"));
    await f.calls.start("conv", "peer");
    expect(f.view()?.message).toBe("Allow the microphone to make calls");
    expect(f.sent).toEqual([]);
  });

  it("sends the offer soon after the first relay route, not after every one", async () => {
    const f = fakes();
    f.pc.iceGatheringState = "gathering"; // and it never completes
    await f.calls.start("conv", "peer");
    f.from("peer", "accept");
    await tick();
    f.pc.found({ candidate: { type: "host" } });
    await vi.advanceTimersByTimeAsync(RELAY_SETTLE_MS);
    expect(kinds(f.sent)).toEqual(["invite"]);
    f.pc.found({ candidate: { type: "relay" } });
    await vi.advanceTimersByTimeAsync(RELAY_SETTLE_MS - 1);
    expect(kinds(f.sent)).toEqual(["invite"]); // over TCP: a moment for a faster one
    await vi.advanceTimersByTimeAsync(1);
    expect(kinds(f.sent)).toEqual(["invite", "offer"]);
    await vi.advanceTimersByTimeAsync(GATHER_TIMEOUT_MS);
    expect(kinds(f.sent)).toEqual(["invite", "offer"]);
  });

  it("goes at once with a relay route over UDP", async () => {
    const f = fakes();
    f.pc.iceGatheringState = "gathering";
    await f.calls.start("conv", "peer");
    f.from("peer", "accept");
    await tick();
    f.pc.found({ candidate: { type: "relay", relayProtocol: "tls" } });
    f.pc.found({ candidate: { type: "relay", relayProtocol: "udp" } });
    await vi.advanceTimersByTimeAsync(50);
    expect(kinds(f.sent)).toEqual(["invite", "offer"]);
  });

  it("gives a dropped connection time to recover, then fails", async () => {
    const f = fakes();
    f.pc.iceGatheringState = "gathering";
    await f.calls.start("conv", "peer");
    f.from("peer", "accept");
    await vi.advanceTimersByTimeAsync(GATHER_TIMEOUT_MS);
    expect(kinds(f.sent)).toEqual(["invite", "offer"]);
    f.state("connected");
    f.state("disconnected");
    await vi.advanceTimersByTimeAsync(DISCONNECT_GRACE_MS - 1);
    f.state("connected");
    f.state("disconnected");
    await vi.advanceTimersByTimeAsync(DISCONNECT_GRACE_MS);
    expect(kinds(f.sent).at(-1)).toBe("end:failed");
  });

  it("does not decline for other devices when a ringing page closes", async () => {
    const f = fakes();
    f.from("peer", "invite");
    f.calls.dispose();
    expect(f.sent).toEqual([]);
    await f.calls.start("conv", "peer");
    f.calls.dispose();
    expect(kinds(f.sent)).toEqual(["invite", "end:cancelled"]);
  });
});
