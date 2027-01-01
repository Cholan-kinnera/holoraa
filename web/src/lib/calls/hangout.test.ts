import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { HangoutSignal, HangoutSignalPayload } from "@/lib/messaging/realtime-types";

import { HangoutController, OFFLINE_LIMIT_MS, PEER_TIMEOUT_MS, type HangoutDeps, type HangoutView } from "./hangout";

function fakes() {
  const track = { enabled: true, stop: vi.fn() };
  const stream = { getTracks: () => [track], getAudioTracks: () => [track] } as unknown as MediaStream;
  const videoTrack = { stop: vi.fn(), onended: null };
  const peers: ReturnType<typeof pc>[] = [];
  function pc() {
    const sender = {
      replaceTrack: vi.fn(async () => {}),
      getParameters: () => ({ encodings: [{} as { maxBitrate?: number }] }),
      setParameters: vi.fn(async (p: { encodings: { maxBitrate?: number }[] }) => void p),
    };
    const self = {
      sender,
      connectionState: "new",
      iceGatheringState: "complete",
      localDescription: null as { sdp: string } | null,
      onconnectionstatechange: null as (() => void) | null,
      addTrack: vi.fn(),
      addTransceiver: vi.fn(() => ({ sender })),
      getTransceivers: () => [{ sender, receiver: { track: { kind: "video" } }, direction: "recvonly" }],
      createDataChannel: () => ({ readyState: "open", send: vi.fn() }),
      createOffer: async () => ({ type: "offer", sdp: "o" }),
      createAnswer: async () => ({ type: "answer", sdp: "a" }),
      setLocalDescription: async (d: { sdp: string }) => void (self.localDescription = d),
      setRemoteDescription: vi.fn(async () => {}),
      close: vi.fn(),
    };
    return self;
  }
  const sent: HangoutSignal[] = [];
  let view: HangoutView | null = null;
  let joins = 0;
  const deps = {
    me: "me",
    send: vi.fn((s: HangoutSignal) => sent.push(s) > 0),
    media: vi.fn(async () => stream),
    camera: vi.fn(async () => videoTrack as unknown as MediaStreamTrack),
    screen: vi.fn(async () => videoTrack as unknown as MediaStreamTrack),
    peer: vi.fn(() => {
      peers.push(pc());
      return peers.at(-1) as unknown as RTCPeerConnection;
    }),
    ice: vi.fn(async () => ({ iceServers: [], relayOnly: true })),
    seal: vi.fn(async (context: { callId: string }, role: string) => `${role}:${context.callId}`),
    open: vi.fn(async () => "sdp"),
    listed: vi.fn(async () => true),
    uuid: () => `join-${++joins}`,
    onChange: (v: HangoutView | null) => void (view = v),
  } satisfies HangoutDeps;
  const hangouts = new HangoutController(deps);
  const person = (userId: string, joinId = `j-${userId}`) => ({ userId, joinId });
  const roster = (...people: { userId: string; joinId: string }[]) => hangouts.roster("group", people);
  const from = (userId: string, kind: HangoutSignalPayload["kind"], extra: Partial<HangoutSignalPayload> = {}) =>
    hangouts.receive({ conversationId: "group", joinId: view!.joinId, kind, fromUserId: userId, fromJoinId: `j-${userId}`, data: "d", ...extra });
  const me = () => person("me", view!.joinId);
  const state = (i: number, s: string) => {
    peers[i]!.connectionState = s;
    peers[i]!.onconnectionstatechange?.();
  };
  return { state, hangouts, deps, peers, sent, track, videoTrack, person, roster, from, me, view: () => view };
}

const tick = () => vi.advanceTimersByTimeAsync(0);

describe("HangoutController", () => {
  beforeEach(() => void vi.useFakeTimers());
  afterEach(() => void vi.useRealTimers());

  it("offers to those who were there first and waits for those who come later", async () => {
    const f = fakes();
    await f.hangouts.join("group");
    expect(f.sent).toEqual([{ conversationId: "group", joinId: "join-1", kind: "join" }]);
    f.roster(f.person("ana"), f.me());
    await tick();
    expect(f.sent.at(-1)).toEqual({ conversationId: "group", joinId: "join-1", kind: "offer", toUserId: "ana", data: "offer:join-1/j-ana" });
    f.roster(f.person("ana"), f.me(), f.person("bo"));
    await tick();
    expect(f.sent.filter((s) => s.kind === "offer")).toHaveLength(1);
    f.from("bo", "offer");
    await tick();
    expect(f.sent.at(-1)).toMatchObject({ kind: "answer", toUserId: "bo", data: "answer:j-bo/join-1" });
    // Relay credentials are asked for once.
    expect(f.deps.ice).toHaveBeenCalledTimes(1);
  });

  it("never connects to someone the signed list doesn't have, or who can't be verified", async () => {
    const f = fakes();
    await f.hangouts.join("group");
    f.deps.listed.mockResolvedValueOnce(false);
    f.roster(f.person("intruder"), f.me());
    await tick();
    expect(f.peers).toHaveLength(0);
    expect(f.view()!.peers[0]!.state).toBe("unverified");

    f.deps.open.mockRejectedValueOnce(new Error("not verified"));
    f.roster(f.person("intruder"), f.me(), f.person("mallory"));
    f.from("mallory", "offer");
    await tick();
    expect(f.peers).toHaveLength(0);
    expect(f.view()!.peers[1]!.state).toBe("unverified");
  });

  it("joins afresh when a connection it offered never comes up, and gives up in the end", async () => {
    const f = fakes();
    await f.hangouts.join("group");
    for (const joinId of ["join-1", "join-2", "join-3"]) {
      expect(f.view()!.joinId).toBe(joinId);
      f.roster(f.person("ana"), f.me());
      await vi.advanceTimersByTimeAsync(PEER_TIMEOUT_MS);
    }
    expect(f.view()!.joinId).toBe("join-3");
    expect(f.view()!.peers[0]!.state).toBe("failed");
    expect(f.peers.slice(0, 2).every((p) => p.close.mock.calls.length === 1)).toBe(true);
  });

  it("starts a pair over when a reconnect changed who was there first", async () => {
    const f = fakes();
    await f.hangouts.join("group");
    f.roster(f.me());
    f.roster(f.me(), f.person("ana"));
    f.from("ana", "offer");
    await tick();
    f.hangouts.reconnected();
    expect(f.sent.at(-1)).toMatchObject({ kind: "join", joinId: "join-1" });
    f.roster(f.person("ana"), f.me());
    await tick();
    expect(f.peers[0]!.close).toHaveBeenCalled();
    expect(f.sent.at(-1)).toMatchObject({ kind: "offer", toUserId: "ana" });
  });

  it("sends a camera that was already on to those it offers to", async () => {
    const f = fakes();
    await f.hangouts.join("group", { camera: true });
    f.roster(f.person("ana"), f.me());
    await tick();
    expect(f.peers[0]!.sender.replaceTrack).toHaveBeenCalledWith(f.videoTrack);
  });

  it("does not come back by itself after being gone too long", async () => {
    const f = fakes();
    await f.hangouts.join("group");
    f.roster(f.me());
    f.hangouts.offline();
    vi.setSystemTime(Date.now() + OFFLINE_LIMIT_MS + 1_000);
    f.hangouts.reconnected();
    expect(f.sent.map((s) => s.kind)).toEqual(["join", "leave"]);
    expect(f.view()).toMatchObject({ phase: "ended", message: "You were disconnected. Join again" });
    expect(f.track.stop).toHaveBeenCalled();

    // Slept without the socket ever saying so.
    const g = fakes();
    await g.hangouts.join("group");
    g.roster(g.me());
    vi.setSystemTime(Date.now() + 3_600_000);
    await vi.advanceTimersByTimeAsync(5_000);
    expect(g.view()?.phase ?? "ended").toBe("ended");
    expect(g.track.stop).toHaveBeenCalled();
  });

  it("asks for relay credentials again after a failure", async () => {
    const f = fakes();
    await f.hangouts.join("group");
    f.deps.ice.mockRejectedValueOnce(new Error("alone"));
    f.roster(f.me(), f.person("bo"));
    f.from("bo", "offer");
    await tick();
    f.roster(f.me(), f.person("cy"));
    f.from("cy", "offer");
    await tick();
    expect(f.sent.at(-1)).toMatchObject({ kind: "answer", toUserId: "cy" });
  });

  it("keeps working connections when one pair never comes up", async () => {
    const f = fakes();
    await f.hangouts.join("group");
    f.roster(f.person("ana"), f.person("bo"), f.me());
    await tick();
    f.state(0, "connected");
    await vi.advanceTimersByTimeAsync(PEER_TIMEOUT_MS);
    expect(f.view()!.joinId).toBe("join-1");
    expect(f.view()!.peers.map((p) => p.state)).toEqual(["connected", "failed"]);
    expect(f.peers[0]!.close).not.toHaveBeenCalled();
  });

  it("waits for the socket when a connection drops while offline", async () => {
    const f = fakes();
    await f.hangouts.join("group");
    f.roster(f.person("ana"), f.me());
    await tick();
    f.hangouts.offline();
    f.deps.send.mockReturnValueOnce(false);
    f.state(0, "failed");
    expect(f.view()).toMatchObject({ phase: "joining", joinId: "join-2" });
    f.hangouts.reconnected();
    expect(f.sent.at(-1)).toMatchObject({ kind: "join", joinId: "join-2" });
  });

  it("drops someone the signed list no longer has, whatever the server says", async () => {
    const f = fakes();
    await f.hangouts.join("group");
    f.roster(f.person("ana"), f.me());
    await tick();
    f.deps.listed.mockRejectedValueOnce(new Error("offline"));
    f.hangouts.recheck("group");
    await tick();
    expect(f.peers[0]!.close).not.toHaveBeenCalled();
    f.deps.listed.mockResolvedValueOnce(false);
    f.hangouts.recheck("group");
    await tick();
    expect(f.peers[0]!.close).toHaveBeenCalled();
    expect(f.view()!.peers[0]!.state).toBe("unverified");
  });

  it("stops a connection being set up when its person is removed meanwhile", async () => {
    const f = fakes();
    await f.hangouts.join("group");
    let answer: (ice: { iceServers: never[]; relayOnly: boolean }) => void = () => {};
    f.deps.ice.mockReturnValueOnce(new Promise((resolve) => (answer = resolve)));
    f.roster(f.person("ana"), f.me());
    await tick();
    f.deps.listed.mockResolvedValueOnce(false);
    f.hangouts.recheck("group");
    await tick();
    answer({ iceServers: [], relayOnly: true });
    await tick();
    expect(f.peers).toHaveLength(0);
    expect(f.sent.some((s) => s.kind === "offer")).toBe(false);
  });

  it("caps my picture lower as more people are inside", async () => {
    const f = fakes();
    await f.hangouts.join("group");
    f.roster(f.person("ana"), f.me());
    await tick();
    await f.hangouts.show("camera");
    const cap = () => f.peers[0]!.sender.setParameters.mock.calls.at(-1)![0].encodings[0]!.maxBitrate;
    expect(cap()).toBe(2_500_000);
    f.roster(f.person("ana"), f.me(), f.person("bo"), f.person("cy"));
    await tick();
    expect(cap()).toBe(1_000_000);
  });

  it("stops everything on leaving, and says why when put out", async () => {
    const f = fakes();
    await f.hangouts.join("group", { muted: true });
    expect(f.track.enabled).toBe(false);
    f.roster(f.person("ana"), f.me());
    await f.hangouts.show("camera");
    await tick();
    f.from("ana", "end", { reason: "full", data: undefined });
    expect(f.view()).toMatchObject({ phase: "ended", message: "The hangout is full" });
    expect(f.track.stop).toHaveBeenCalled();
    expect(f.videoTrack.stop).toHaveBeenCalled();
    expect(f.peers[0]!.close).toHaveBeenCalled();
    expect(f.hangouts.busy).toBe(false);
  });
});
