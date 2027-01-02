"use client";

import Link from "next/link";
import { useEffect, useLayoutEffect, useRef, useState } from "react";

import { StatusTick } from "@/app/app/c/[conversationId]/MessageList";
import { sealDemo } from "@/lib/demo-seal";
import { gsap, ScrollTrigger } from "@/lib/gsap";

import { Avatar } from "../ui/Avatar";

/**
 * One message, followed from the keyboard to Meera's screen. Wide screens hold
 * the scene still while scrolling drives it; everywhere else the same four
 * steps are a plain list, each with its own picture. landing.css makes that
 * choice with the same media query as WIDE, so nothing jumps when this starts.
 */
const WIDE = "(min-width: 900px) and (min-height: 640px) and (prefers-reduced-motion: no-preference)";
/** Everyone else who allows motion. */
const LIST = "(max-width: 899px) and (prefers-reduced-motion: no-preference), (max-height: 639px) and (prefers-reduced-motion: no-preference)";
const TICKS = ["sending", "sent", "delivered", "read"] as const;
/** When each tick is earned, on the timeline below: it has left, it has arrived, it is open. */
const TICK_AT = [0, 1.95, 3.2, 3.62];
const TICK_LABELS = ["Not sent yet", "Sent", "Delivered", "Read"];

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
    ["Status", "Sent"],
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
  const typed = useRef({ share: 0 });

  // As long as the message, so the bubble keeps its shape while it turns.
  const cipher = sealed ? `${sealed.body.slice(0, Math.max([...text].length, 32))}…` : "Sealing…";
  const note = !sealed
    ? "Sealing…"
    : sealed.ms
      ? `Sealed in ${sealed.ms} ms, here in your browser`
      : "Example. This browser can’t run our encryption";

  // GSAP moves the share typed; this writes the characters. React never touches that span's text.
  const write = useRef(() => {});
  useLayoutEffect(() => {
    write.current = () => {
      const chars = [...text];
      if (liveRef.current) liveRef.current.textContent = chars.slice(0, Math.round(chars.length * typed.current.share)).join("");
    };
    write.current();
  }, [text]);

  useLayoutEffect(() => {
    const root = rootRef.current;
    if (!root) return;
    const q = gsap.utils.selector(root);
    const line = q(".jn-line");
    const rows = q<HTMLElement>(".jn-step");
    // How much of the line leads to a step's dot.
    const reach = (i: number) => rows[i]!.offsetTop / q<HTMLElement>(".jn-rail")[0]!.offsetHeight;
    const mm = gsap.matchMedia();
    mm.add(WIDE, () => {
      const places = q(".jn-places li");
      // One unit of time per step.
      const story = gsap
        .timeline({
          defaults: { ease: "none" },
          scrollTrigger: { trigger: root, start: "top 55%", end: "bottom bottom", scrub: 0.5, invalidateOnRefresh: true },
          onUpdate() {
            const now = this.time();
            setStep(Math.min(3, Math.floor(now)));
            setTick(TICK_AT.filter((at) => at <= now).length - 1);
          },
        })
        .fromTo(line, { scaleY: 0 }, { scaleY: () => reach(1), duration: 1 }, 0)
        .to(line, { scaleY: () => reach(2), duration: 1 }, 1)
        .to(line, { scaleY: () => reach(3), duration: 1 }, 2)
        .to(typed.current, { share: 1, duration: 0.8, onUpdate: () => write.current() }, 0.05)
        .to(q(".jn-bubble__plain"), { clipPath: "inset(0% 0% 0% 100%)", duration: 0.7 }, 1)
        .to(q(".jn-light--words"), { opacity: 0, duration: 0.7 }, 1)
        .fromTo(q(".jn-note"), { opacity: 0 }, { opacity: 1, duration: 0.12 }, 1.66)
        .to(q(".jn-meta"), { opacity: 0, duration: 0.1 }, 1.84)
        // To the middle, where the server is.
        .to(places[0]!, { opacity: 0, duration: 0.15 }, 1.95)
        .fromTo(places[1]!, { opacity: 0 }, { opacity: 1, duration: 0.15 }, 2.15)
        .to(q(".jn-bubble"), { scale: 0.6, xPercent: 20, duration: 0.4, ease: "power2.inOut" }, 1.95)
        .to(q(".jn-stage .jn-held"), { opacity: 0, duration: 0.12 }, 2.95)
        // On to Meera. Her side of the chat: the corner that points at the sender moves to the left.
        .to(places[1]!, { opacity: 0, duration: 0.15 }, 2.95)
        .fromTo(places[2]!, { opacity: 0 }, { opacity: 1, duration: 0.15 }, 3.15)
        .to(q(".jn-bubble"), { scale: 1, xPercent: 0, borderRadius: "40px 40px 40px 12px", duration: 0.4, ease: "power2.inOut" }, 2.95)
        .set(q(".jn-note"), { opacity: 0 }, 2.5)
        .to(q(".jn-meta"), { opacity: 1, duration: 0.1 }, 3.25)
        .fromTo(q(".jn-bubble__open"), { clipPath: "inset(0% 100% 0% 0%)" }, { clipPath: "inset(0% 0% 0% 0%)", duration: 0.35, ease: "power1.inOut" }, 3.3)
        .fromTo(q(".jn-light--open"), { opacity: 0 }, { opacity: 1, duration: 0.4 }, 3.3)
        .to({}, { duration: 0.3 }, 3.7);
      // One tween each: a stagger forgets to hide its later rows again when the page is measured anew.
      q(".jn-stage .jn-held > div").forEach((row, i) =>
        story.fromTo(row, { clipPath: "inset(0% 100% 0% 0%)" }, { clipPath: "inset(0% 0% 0% 0%)", duration: 0.2, ease: "power2.out" }, 2.25 + i * 0.06),
      );
    });
    mm.add(LIST, () => {
      // The end of the line stays 60% down the screen, and lights each dot as it passes.
      gsap.from(line, { scaleY: 0, ease: "none", scrollTrigger: { trigger: q(".jn-rail")[0], start: "top 60%", end: "bottom 60%", scrub: true } });
      rows.forEach((row, i) => {
        ScrollTrigger.create({ trigger: row, start: "top 60%", onEnter: () => setStep(i), onLeaveBack: () => setStep(Math.max(0, i - 1)) });
        const still = row.querySelector(".jn-step__still");
        gsap.from(still, { clipPath: "inset(0% 100% 0% 0%)", duration: 0.9, ease: "power2.inOut", clearProps: "clipPath", scrollTrigger: { trigger: still, start: "top 80%", once: true } });
      });
    });
    return () => mm.revert();
  }, []);

  const steps = [
    {
      title: "You type",
      body: "Plain words, on your own screen. Send Meera something in the demo and this becomes your message.",
      still: (
        <>
          <p className="jn-still jn-still--plain">{text}</p>
          <p className="jn-still__note">
            {TICK_LABELS[0]} <StatusTick status="sending" />
          </p>
        </>
      ),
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
          Our server can see who it’s from and for, when, and roughly how long it is. Never what it says.{" "}
          <Link href="/privacy#not-hidden">Everything we can see</Link>
        </>
      ),
      still: <Held sealed={sealed} />,
    },
    {
      title: "Meera opens it",
      body: "Only her devices and yours hold the keys. The ticks light up when she has read it.",
      still: (
        <>
          <p className="jn-still jn-still--open">{sealed?.opened ?? "Opening…"}</p>
          <div className="jn-still__note">
            <Avatar src="/people/meera.webp" alt="Meera" size="xs" />
            {sealed && !sealed.ms ? "Example" : TICK_LABELS[3]} <StatusTick status="read" />
          </div>
        </>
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
              <li key={title} className="jn-step" data-state={i === step ? "now" : i < step ? "done" : "next"} data-lit={i <= step}>
                <span className="jn-dot" />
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
          <ul className="jn-places">
            <li>Your browser</li>
            <li>Our server</li>
            <li>
              <Avatar src="/people/meera.webp" alt="" size="sm" /> Meera’s phone
            </li>
          </ul>
          <div className="jn-bubble" data-size={sizeOf(text)}>
            <p className="jn-bubble__sealed">{cipher}</p>
            <p className="jn-bubble__plain">
              <span>
                <span ref={liveRef} />
                {step === 0 ? <i className="jn-caret" /> : null}
              </span>
            </p>
            <p className="jn-bubble__open">{sealed?.opened}</p>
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
