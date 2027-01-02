"use client";

import { chatName } from "@/lib/messaging/look";
import Link from "next/link";
import { createContext, useContext, useEffect, useRef, useState, type ReactNode } from "react";

import { createCallIceAction } from "@/app/app/messages/actions";
import { Avatar } from "@/components/ui/Avatar";
import { Headphones, Maximize2, Mic, MicOff, PhoneOff } from "@/components/ui/Icons";
import { HangoutController, type HangoutView } from "@/lib/calls/hangout";
import { openDescription, sealDescription } from "@/lib/calls/signature";
import { device } from "@/lib/e2e/client";
import { inGroup, staleGroup } from "@/lib/e2e/groupClient";
import { personName, type Group } from "@/lib/messaging/groups";
import type { HangoutPerson } from "@/lib/messaging/realtime-types";
import { generateUuid } from "@/lib/messaging/useRealtimeSocket";
import { useMessaging } from "@/lib/messaging/useMessaging";
import { playPop, unlockSounds } from "@/lib/sounds";

import { useCalls } from "./Calls";
import { HangoutRoom, JoinHangout, type Face } from "./HangoutScreens";

interface Hangouts {
  /** Who is inside each group's hangout right now. */
  rooms: ReadonlyMap<string, HangoutPerson[]>;
  /** The group whose hangout this tab is in. */
  mine: string | null;
  /** Whether joining is possible at all. */
  enabled: boolean;
  /** Shows who is inside, and the way in. */
  ask: (groupId: string) => void;
}

const HangoutsContext = createContext<Hangouts | null>(null);
/** Null outside the app shell. */
export const useHangouts = () => useContext(HangoutsContext);

const cameraConstraints = (facingMode: string) => ({
  video: { facingMode, width: { ideal: 1280 }, height: { ideal: 720 }, frameRate: { ideal: 30, max: 30 } },
});
const camera = async (facing: string) => (await navigator.mediaDevices.getUserMedia(cameraConstraints(facing))).getVideoTracks()[0]!;

/** Holds the one hangout of this tab above the pages, like CallProvider. */
export function HangoutProvider({ userId, children }: { userId: string; children: ReactNode }) {
  const { subscribe, sendHangout, conversations, connectionState } = useMessaging();
  const calls = useCalls();
  const [rooms, setRooms] = useState<ReadonlyMap<string, HangoutPerson[]>>(new Map());
  const [view, setView] = useState<HangoutView | null>(null);
  const [asking, setAsking] = useState<string | null>(null);
  // Shrunk for this group only: the next one opens full.
  const [smallFor, setSmallFor] = useState<string | null>(null);
  const [hangouts, setHangouts] = useState<HangoutController | null>(null);

  useEffect(() => {
    const controller = new HangoutController({
      me: userId,
      send: sendHangout,
      media: () =>
        navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true } }),
      camera,
      screen: async () =>
        (await navigator.mediaDevices.getDisplayMedia({ video: { frameRate: { max: 15 } } })).getVideoTracks()[0]!,
      peer: (config) => new RTCPeerConnection(config),
      ice: async (joinId) => {
        const res = await createCallIceAction(joinId);
        if (!res.ok) throw new Error(res.message);
        return res;
      },
      seal: async (context, role, sdp) => sealDescription(await device(), context, role, sdp),
      // Only a key of someone on the group's signed list (ADR 0016).
      open: (context, role, data) =>
        openDescription(data, context, role, (key) => inGroup(context.conversationId, context.from, key)),
      listed: (groupId, peerId) => inGroup(groupId, peerId),
      uuid: generateUuid,
      onChange: setView,
    });
    const offs = [
      subscribe("hangout.signal", (p) => controller.receive(p)),
      subscribe("group.updated", ({ conversationId }) => {
        staleGroup(conversationId);
        controller.recheck(conversationId);
      }),
      subscribe("hangout.updated", ({ conversationId, people }) => {
        setRooms((old) => {
          const next = new Map(old);
          if (people.length > 0) next.set(conversationId, people);
          else next.delete(conversationId);
          return next;
        });
        controller.roster(conversationId, people);
      }),
    ];
    const leave = () => controller.dispose();
    window.addEventListener("pagehide", leave);
    const ready = window.setTimeout(() => setHangouts(controller), 0);
    return () => {
      window.clearTimeout(ready);
      window.removeEventListener("pagehide", leave);
      offs.forEach((off) => off());
      controller.dispose();
    };
  }, [userId, sendHangout, subscribe]);

  // A new connection is told about every room that is still on, so start empty.
  useEffect(() => {
    if (connectionState === "CONNECTED") hangouts?.reconnected();
    else {
      hangouts?.offline();
      const clear = window.setTimeout(() => setRooms(new Map()), 0);
      return () => window.clearTimeout(clear);
    }
  }, [connectionState, hangouts]);

  const live = view && view.phase !== "ended" ? view.groupId : null;
  useEffect(() => {
    if (!live) return;
    playPop("picked");
    return () => playPop("ended");
  }, [live]);

  const faceOf = (groupId: string) => {
    const group = conversations.find((c) => c.id === groupId)?.group;
    return (id: string): Face => {
      const p = group?.people.find((x) => x.id === id);
      return p ? { name: personName(p), avatar: p.avatarUrl } : { name: "Someone" };
    };
  };
  const titleOf = (groupId: string) => {
    const chat = conversations.find((c) => c.id === groupId);
    return chat ? chatName(chat) : "Hangout";
  };
  const small = !!view && smallFor === view.groupId;

  return (
    <HangoutsContext.Provider
      value={{
        rooms,
        mine: live,
        enabled: !!calls?.enabled && !calls.busy,
        ask: (groupId) => (groupId === live ? setSmallFor(null) : setAsking(groupId)),
      }}
    >
      {children}
      {asking && (
        <JoinHangout
          title={titleOf(asking)}
          inside={(rooms.get(asking) ?? []).map((p) => faceOf(asking)(p.userId))}
          camera={() => camera("user")}
          onClose={() => setAsking(null)}
          onJoin={(options) => {
            unlockSounds();
            setAsking(null);
            setSmallFor(null);
            // One at a time: joining here leaves the other one.
            if (live) hangouts?.leave();
            void hangouts?.join(asking, options);
          }}
        />
      )}
      {view && !small && (
        <HangoutRoom
          view={view}
          title={titleOf(view.groupId)}
          me={faceOf(view.groupId)(userId)}
          faceOf={faceOf(view.groupId)}
          onMute={() => hangouts?.toggleMute()}
          onShow={(kind, facing) => void hangouts?.show(kind, facing)}
          onShrink={() => setSmallFor(view.groupId)}
          onLeave={() => hangouts?.leave()}
        />
      )}
      {view && small && (
        <section className="call-bar" aria-label="Hangout">
          <span className="call-bar__who">
            <Link href={`/app/c/${view.groupId}`} className="person__name">
              {titleOf(view.groupId)}
            </Link>
            <span className="person__note" role="status">
              {view.message ??
                `${view.peers.length + 1} here${view.sending === "screen" ? " · sharing your screen" : view.sending === "camera" ? " · camera on" : ""}`}
            </span>
          </span>
          {view.phase !== "ended" && (
            <span className="call__actions">
              <button type="button" className="call-bar__btn" aria-label="Open the hangout" title="Open the hangout" onClick={() => setSmallFor(null)}>
                <Maximize2 size={18} />
              </button>
              <button
                type="button"
                className="call-bar__btn"
                aria-label={view.muted ? "Unmute" : "Mute"}
                title={view.muted ? "Unmute" : "Mute"}
                aria-pressed={view.muted}
                onClick={() => hangouts?.toggleMute()}
              >
                {view.muted ? <MicOff size={18} /> : <Mic size={18} />}
              </button>
              <button type="button" className="call-bar__btn call__end" aria-label="Leave" title="Leave the hangout" onClick={() => hangouts?.leave()}>
                <PhoneOff size={18} />
              </button>
            </span>
          )}
        </section>
      )}
      {view?.peers.map((p) => <Sound key={p.joinId} stream={p.audio} />)}
    </HangoutsContext.Provider>
  );
}

/** One person's sound. Joining was a tap, so the browser lets it play. */
function Sound({ stream }: { stream: MediaStream | null }) {
  const ref = useRef<HTMLAudioElement>(null);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    el.srcObject = stream;
    // Held back anyway: the next tap anywhere starts it.
    const retry = () => void el.play().catch(() => {});
    if (stream) el.play().catch(() => document.addEventListener("pointerdown", retry, { once: true }));
    return () => document.removeEventListener("pointerdown", retry);
  }, [stream]);
  return <audio ref={ref} autoPlay />;
}

/** The hangout pill in a group's header. It glows while people are inside. */
export function HangoutButton({ groupId }: { groupId: string }) {
  const hangouts = useHangouts();
  if (!hangouts?.enabled) return null;
  const inside = hangouts.rooms.get(groupId)?.length ?? 0;
  const live = inside > 0 && hangouts.mine !== groupId;
  return (
    <button
      type="button"
      className={live ? "hangout-pill hangout-pill--live" : "hangout-pill"}
      title={live ? "Join the hangout" : "Start a hangout"}
      onClick={() => hangouts.ask(groupId)}
    >
      <Headphones size={16} />
      <span>{live ? "Join hangout" : "Hangout"}</span>
    </button>
  );
}

/** Under a group's header while people are inside. It never rings. */
export function HangoutBar({ group }: { group: Group }) {
  const hangouts = useHangouts();
  const inside = hangouts?.rooms.get(group.id);
  // Inside this one already: the floating bar or the room says so.
  if (!hangouts || !inside || hangouts.mine === group.id) return null;
  const people = inside.map((i) => group.people.find((p) => p.id === i.userId)).filter((p) => !!p);
  const names = people.map(personName);
  const who = names.length > 2 ? `${names.slice(0, -1).join(", ")} and ${names.at(-1)}` : names.join(" and ");
  return (
    <div className="hangout-bar">
      <span className="hangout-bar__faces" aria-hidden="true">
        {people.map((p) => (
          <Avatar key={p.id} src={p.avatarUrl} alt={personName(p)} size="sm" />
        ))}
      </span>
      <p role="status">
        {who || "Someone"} {names.length > 1 ? "are" : "is"} hanging out
      </p>
      {hangouts.enabled && (
        <button type="button" className="btn btn--primary btn--sm" onClick={() => hangouts.ask(group.id)}>
          Join
        </button>
      )}
    </div>
  );
}
