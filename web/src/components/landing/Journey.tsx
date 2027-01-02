"use client";

import Link from "next/link";
import { useEffect, useLayoutEffect, useRef, useState } from "react";

import { StatusTick } from "@/app/app/c/[conversationId]/MessageList";
import { sealDemo } from "@/lib/demo-seal";
import { gsap } from "@/lib/gsap";
import { scramble } from "@/lib/scramble";

import { Avatar } from "../ui/Avatar";

/**
 * One message, followed from the keyboard to Meera's screen. Wide screens hold
 * the scene still while scrolling drives it; everywhere else the same four
 * steps are a plain list, each with its own picture. landing.css makes that
 * choice with the same media query as WIDE, so nothing jumps when this starts.
 */
const WIDE = "(min-width: 900px) and (min-height: 640px) and (prefers-reduced-motion: no-preference)";
const TICKS = ["sending", "sent", "delivered", "read"] as const;
/** When each tick is earned, on the timeline below: it has left, it has arrived, it is open. */
const TICK_AT = [0, 1.95, 3.2, 3.62];
const TICK_LABELS = ["Sending", "Sent", "Delivered", "Read"];

// Only for browsers without the needed cryptography, and always labelled as an example.
const EXAMPLE = { body: "q7Vd0hX2mLrY_9sKfTgB4nWc1ZpUeA8jOi3-HxRtQvMk6yNbEwSa5DlGuJzCoP", bytes: 768 };

interface Sealed {
  body: string;
  bytes: number;
  opened: string;
  at: string;
  /** Null for the labelled example. */
  ms: string | null;
}

/** Runs the app's own encryption on the text. Null until it is done. */
function useSealed(text: string): Sealed | null {
  const [sealed, setSealed] = useState<Sealed | null>(null);
  useEffect(() => {
    let current = true;
    const show = (rest: Omit<Sealed, "at">) => {
      if (current) setSealed({ ...rest, at: new Date().toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" }) });
    };
    sealDemo(text).then(
      // The part after the last dot is the sealed text; what comes before says how to open it.
      ({ envelope, opened, sealMs }) =>
        show({ body: envelope.slice(envelope.lastIndexOf(".") + 1), bytes: envelope.length, opened, ms: sealMs < 1 ? "under 1" : sealMs.toFixed(1) }),
      () => show({ ...EXAMPLE, opened: text, ms: null }),
    );
    return () => {
      current = false;
    };
  }, [text]);
  return sealed;
}

const sizeOf = (text: string) => (text.length > 110 ? "s" : text.length > 42 ? "m" : "l");

function Held({ sealed }: { sealed: Sealed | null }) {
  const rows = [
    ["From", "You"],
    ["To", "Meera"],
    ["When", sealed?.at ?? "Now"],
    ["Size", sealed ? `${sealed.bytes} bytes, sealed` : "A rough size"],
  ];
  return (
    <dl className="jn-held">
      {rows.map(([name, value]) => (
        <div key={name}>
          <dt>{name}</dt>
          <dd>{value}</dd>
        </div>
      ))}
    </dl>
  );
}

export function Journey({ text }: { text: string }) {
  const sealed = useSealed(text);
  const [step, setStep] = useState(0);
  const [tick, setTick] = useState(0);
  const rootRef = useRef<HTMLElement>(null);
  const liveRef = useRef<HTMLSpanElement>(null);
  const progress = useRef({ typed: 0, sealed: 0 });

  // As long as the message, so the bubble keeps its shape while it turns.
  const cipher = sealed ? `${sealed.body.slice(0, Math.max([...text].length, 32))}…` : "Sealing…";
  const note = !sealed
    ? "Sealing…"
    : sealed.ms
      ? `Sealed in ${sealed.ms} ms, here in your browser`
      : "Example. This browser can’t run our encryption";

  // GSAP moves the numbers; this writes the characters. React never touches that span's text.
  const draw = useRef(() => {});
  useLayoutEffect(() => {
    draw.current = () => {
      const { typed, sealed: p } = progress.current;
      const chars = [...text];
      const shown = typed < 1 ? chars.slice(0, Math.round(chars.length * typed)).join("") : scramble(text, cipher, p);
      const live = liveRef.current;
      if (!live) return;
      live.textContent = shown;
      // Words wrap between words; sealed text has none.
      live.style.wordBreak = typed === 1 && p > 0.5 ? "break-all" : "";
    };
    draw.current();
  }, [text, cipher]);

  useLayoutEffect(() => {
    const root = rootRef.current;
    if (!root) return;
    const q = gsap.utils.selector(root);
    const mm = gsap.matchMedia();
    mm.add(WIDE, () => {
      const write = () => draw.current();
      // One unit of time per step.
      gsap
        .timeline({
          defaults: { ease: "none" },
          scrollTrigger: { trigger: root, start: "top 55%", end: "bottom bottom", scrub: 0.5 },
          onUpdate() {
            const now = this.time();
            setStep(Math.min(3, Math.floor(now)));
            setTick(TICK_AT.filter((at) => at <= now).length - 1);
          },
        })
        // The line reaches each tick as it is earned.
        .fromTo(q(".jn-line"), { scaleY: 0 }, { scaleY: 0.27, duration: TICK_AT[1] }, 0)
        .to(q(".jn-line"), { scaleY: 0.54, duration: TICK_AT[2]! - TICK_AT[1]! }, TICK_AT[1])
        .to(q(".jn-line"), { scaleY: 0.82, duration: TICK_AT[3]! - TICK_AT[2]! }, TICK_AT[2])
        .to(progress.current, { typed: 1, duration: 0.8, onUpdate: write }, 0.05)
        .to(progress.current, { sealed: 1, duration: 0.7, onUpdate: write }, 1)
        .to(q(".jn-bubble__plain"), { clipPath: "inset(0% 0% 0% 100%)", duration: 0.7 }, 1)
        .to(q(".jn-light--words"), { opacity: 0, duration: 0.7 }, 1)
        .fromTo(q(".jn-note"), { opacity: 0 }, { opacity: 1, duration: 0.12 }, 1.66)
        .to(q(".jn-note"), { opacity: 0, duration: 0.1 }, 1.95)
        .to(q(".jn-places"), { xPercent: -100, duration: 0.4, ease: "power2.inOut" }, 1.95)
        .to(q(".jn-bubble"), { scale: 0.6, duration: 0.4, ease: "power2.inOut" }, 1.95)
        .fromTo(q(".jn-stage .jn-held > div"), { clipPath: "inset(0% 100% 0% 0%)" }, { clipPath: "inset(0% 0% 0% 0%)", duration: 0.2, stagger: 0.07, ease: "power2.out" }, 2.25)
        .to(q(".jn-stage .jn-held"), { opacity: 0, duration: 0.12 }, 2.95)
        .to(q(".jn-places"), { xPercent: -200, duration: 0.4, ease: "power2.inOut" }, 2.95)
        // Her side of the chat: the corner that points at the sender moves to the left.
        .to(q(".jn-bubble"), { scale: 1, borderRadius: "40px 40px 40px 12px", duration: 0.4, ease: "power2.inOut" }, 2.95)
        .fromTo(q(".jn-bubble__open"), { clipPath: "inset(0% 100% 0% 0%)" }, { clipPath: "inset(0% 0% 0% 0%)", duration: 0.35, ease: "power1.inOut" }, 3.3)
        .fromTo(q(".jn-light--open"), { opacity: 0 }, { opacity: 1, duration: 0.4 }, 3.3)
        .to({}, { duration: 0.3 }, 3.7);
    });
    return () => mm.revert();
  }, []);

  const steps = [
    {
      title: "You type",
      body: "Plain words, on your own screen. Send Meera something in the demo and this becomes your message.",
      still: <p className="jn-still jn-still--plain">{text}</p>,
    },
    {
      title: "It’s sealed",
      body: `Your browser locks it before it leaves, with the same encryption the app uses.${sealed?.ms ? " This one is real, made just now." : ""}`,
      still: (
        <>
          <p className="jn-still jn-still--sealed">{cipher}</p>
          <p className="jn-still__note">{note}</p>
        </>
      ),
    },
    {
      title: "We carry it",
      body: (
        <>
          Our server can see who it’s for, when, and roughly how long it is. Never what it says.{" "}
          <Link href="/privacy">Everything we can see</Link>
        </>
      ),
      still: <Held sealed={sealed} />,
    },
    {
      title: "Meera opens it",
      body: "Only her devices and yours hold the keys. The ticks light up when she has read it.",
      still: (
        <div className="jn-still__meera">
          <Avatar src="/people/meera.webp" alt="Meera" size="sm" />
          <p className="jn-still jn-still--open">{sealed?.opened ?? "Opening…"}</p>
          {sealed && !sealed.ms ? <p className="jn-still__note">Example</p> : null}
        </div>
      ),
    },
  ];

  return (
    <section className="jn" id="journey" ref={rootRef} aria-labelledby="journey-title">
      <div className="jn-pin">
        <div className="jn-copy">
          <h2 id="journey-title" className="jn-title">
            Follow one message
          </h2>
          <ol className="jn-steps">
            <li className="jn-rail" role="presentation" aria-hidden="true">
              <span className="jn-line" />
            </li>
            {steps.map(({ title, body, still }, i) => (
              <li key={title} className="jn-step" data-state={i === step ? "now" : i < step ? "done" : "next"} data-ticked={i <= tick}>
                <StatusTick status={TICKS[i]!} />
                <div className="jn-step__text">
                  <h3>{title}</h3>
                  <p>{body}</p>
                </div>
                <div className="jn-step__still">{still}</div>
              </li>
            ))}
          </ol>
        </div>

        <div className="jn-stage" aria-hidden="true">
          <div className="jn-light jn-light--words" />
          <div className="jn-light jn-light--open" />
          <div className="jn-window">
            <ul className="jn-places">
              <li>Your browser</li>
              <li>Our server</li>
              <li>
                <Avatar src="/people/meera.webp" alt="" size="sm" /> Meera’s phone
              </li>
            </ul>
          </div>
          <div className="jn-bubble" data-size={sizeOf(text)}>
            <div className="jn-bubble__plain" />
            <p className="jn-bubble__text">
              <span ref={liveRef} />
              {step === 0 ? <i className="jn-caret" /> : null}
            </p>
            <div className="jn-bubble__open">
              <p className="jn-bubble__text">{sealed?.opened}</p>
            </div>
          </div>
          <div className="jn-meta">
            <span className="jn-note">{note}</span>
            <span className="jn-tick">
              {TICK_LABELS[tick]} <StatusTick key={tick} status={TICKS[tick]!} />
            </span>
          </div>
          <Held sealed={sealed} />
          {sealed && !sealed.ms && step > 1 ? <p className="jn-example">Example</p> : null}
        </div>
      </div>
    </section>
  );
}
