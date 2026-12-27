"use client";

import { useCallback, useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore, type FormEvent } from "react";

import { MessageList } from "@/app/app/c/[conversationId]/MessageList";
import { gsap } from "@/lib/gsap";
import type { MessageDeliveryStatus, UiMessage } from "@/lib/messaging/state";

import { Avatar } from "../ui/Avatar";

/**
 * The hero phone. It renders the real chat MessageList with local, scripted
 * state: what the visitor types moves through sent, delivered and read, then
 * Meera answers. Nothing leaves the browser. On wide screens with motion
 * allowed, the phone opens into its layers and closes again as the
 * hero section scrolls.
 */

export const DEMO_MAX_LENGTH = 200;
export const DEMO_STEPS = { sent: 300, delivered: 900, read: 1800, typing: 2300, reply: 3600 } as const;
const KEEP = 30;
const ME = "demo-me";
const MEERA = "demo-meera";
const REPLIES = [
  "Ha, perfect. See you at nine.",
  "Saving you a seat by the window.",
  "Okay, now I'm curious. Tell me tonight.",
  "Deal. Bring the playlist.",
];

function message(n: number, senderId: string, content: string, deliveryStatus: MessageDeliveryStatus): UiMessage {
  const id = `demo-${n}`;
  return {
    id,
    clientMessageId: id,
    conversationId: "demo",
    senderId,
    content,
    sequenceNum: n,
    createdAt: new Date().toISOString(),
    deliveryStatus,
  };
}

const OPENING: UiMessage[] = [
  message(1, MEERA, "Are you around tonight?", "read"),
  message(2, ME, "After nine. Same place as last time?", "read"),
];

const noop = () => () => {};

/** True only in the browser. Message times use the visitor's time zone, so the thread renders client-side. */
function useIsClient(): boolean {
  return useSyncExternalStore(noop, () => true, () => false);
}

const LABELS = ["Message requests first", "Read on every device", "Back in order after offline", "Email-verified accounts"];

export function PhoneDemo() {
  const isClient = useIsClient();
  const [messages, setMessages] = useState<UiMessage[]>(OPENING);
  const [text, setText] = useState("");
  const [typing, setTyping] = useState(false);
  const counter = useRef(OPENING.length);
  const replyIndex = useRef(0);
  const replyPending = useRef(false);
  const timers = useRef<number[]>([]);

  const stageRef = useRef<HTMLDivElement>(null);
  const listRef = useRef<HTMLDivElement>(null);

  useEffect(() => () => timers.current.forEach((t) => window.clearTimeout(t)), []);

  useEffect(() => {
    const list = listRef.current;
    if (list) {
      list.scrollTop = list.scrollHeight;
    }
  }, [messages, typing]);

  const later = useCallback((ms: number, fn: () => void) => {
    timers.current.push(window.setTimeout(fn, ms));
  }, []);

  const append = useCallback((m: UiMessage) => setMessages((prev) => [...prev, m].slice(-KEEP)), []);

  const setStatus = useCallback((id: string, deliveryStatus: MessageDeliveryStatus) => {
    setMessages((prev) => prev.map((m) => (m.id === id ? { ...m, deliveryStatus } : m)));
  }, []);

  const send = useCallback(
    (event: FormEvent<HTMLFormElement>) => {
      event.preventDefault();
      const content = text.trim().slice(0, DEMO_MAX_LENGTH);
      if (!content) {
        return;
      }
      setText("");
      const mine = message(++counter.current, ME, content, "sending");
      append(mine);
      later(DEMO_STEPS.sent, () => setStatus(mine.id, "sent"));
      later(DEMO_STEPS.delivered, () => setStatus(mine.id, "delivered"));
      later(DEMO_STEPS.read, () => setStatus(mine.id, "read"));
      if (replyPending.current) {
        return;
      }
      replyPending.current = true;
      later(DEMO_STEPS.typing, () => setTyping(true));
      later(DEMO_STEPS.reply, () => {
        setTyping(false);
        replyPending.current = false;
        append(message(++counter.current, MEERA, REPLIES[replyIndex.current++ % REPLIES.length]!, "read"));
      });
    },
    [text, append, later, setStatus],
  );

  useLayoutEffect(() => {
    const stage = stageRef.current;
    const trigger = stage?.closest("[data-assemble]");
    if (!stage || !trigger) {
      return;
    }
    const q = gsap.utils.selector(stage);
    const mm = gsap.matchMedia();
    mm.add("(min-width: 900px) and (prefers-reduced-motion: no-preference)", () => {
      gsap
        .timeline({ defaults: { ease: "none", duration: 0.4 }, scrollTrigger: { trigger, start: "top top", end: "bottom bottom", scrub: 0.6 } })
        // Whole at first, opened to show its layers half way, whole again.
        .to(q(".ph-scene"), { rotateX: 12, rotateY: -16, rotateZ: 2, scale: 0.92 }, 0)
        .to(q(".ph-frame"), { z: -120, opacity: 0.45 }, 0)
        .to(q(".ph-header"), { y: -24, z: 40 }, 0)
        .to(q(".ph-thread"), { z: 70 }, 0)
        .to(q(".ph-composer"), { y: 24, z: 100 }, 0)
        .from(q(".ph-labels li"), { opacity: 0, x: -12, stagger: 0.05 }, 0.1)
        .to(q(".ph-scene"), { rotateX: 0, rotateY: 0, rotateZ: 0, scale: 1 }, 0.6)
        .to(q(".ph-frame"), { z: 0, opacity: 1 }, 0.6)
        .to(q(".ph-header, .ph-thread, .ph-composer"), { y: 0, z: 0 }, 0.6)
        .to(q(".ph-labels li"), { opacity: 0, x: -12, stagger: 0.03 }, 0.6)
        .from(q(".ph-hint"), { opacity: 0, y: 8 }, 0.82);
    });
    mm.add("(max-width: 899px) and (prefers-reduced-motion: no-preference)", () => {
      gsap.from(q(".ph-header, .ph-thread, .ph-composer"), {
        y: 28,
        opacity: 0,
        stagger: 0.12,
        duration: 0.7,
        ease: "power3.out",
        scrollTrigger: { trigger: stage, start: "top 85%" },
      });
    });
    return () => mm.revert();
  }, []);

  return (
    <div className="ph-stage" ref={stageRef}>
      <div className="ph-scene">
        <div className="ph-frame" aria-hidden="true" />
        <div className="ph-header">
          <Avatar src="/people/meera.webp" alt="Meera" size="md" presence="online" />
          <span>
            <span className="ph-header__name">Meera</span>
            <span className="ph-header__status">{typing ? "typing…" : "Online"}</span>
          </span>
        </div>
        <div className="ph-thread" ref={listRef} data-lenis-prevent>
          {isClient ? <MessageList messages={messages} currentUserId={ME} plain /> : null}
          {typing ? (
            <p className="ph-typing" aria-hidden="true">
              <span />
              <span />
              <span />
            </p>
          ) : null}
        </div>
        <form className="ph-composer" onSubmit={send}>
          <label className="sr-only" htmlFor="demo-input">
            Message Meera (demo)
          </label>
          <input
            id="demo-input"
            className="ph-composer__input"
            value={text}
            onChange={(e) => setText(e.target.value)}
            maxLength={DEMO_MAX_LENGTH}
            placeholder="Message Meera"
            autoComplete="off"
          />
          <button type="submit" className="ph-composer__send" aria-label="Send" disabled={!text.trim()}>
            <svg width="18" height="18" viewBox="0 0 24 24" aria-hidden="true">
              <path d="M4 12h14M12 5l7 7-7 7" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
            </svg>
          </button>
        </form>
      </div>
      <ul className="ph-labels" aria-hidden="true">
        {LABELS.map((label) => (
          <li key={label}>{label}</li>
        ))}
      </ul>
      <p className="ph-hint">Demo. Try sending Meera a message. Nothing you type leaves your browser.</p>
    </div>
  );
}
