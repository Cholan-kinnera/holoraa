"use client";

import { useLayoutEffect, useRef, useState } from "react";

import { gsap, SplitText } from "@/lib/gsap";

import { ButtonLink } from "../ui/ButtonLink";
import { Glow } from "./Glow";
import { Journey } from "./Journey";
import { PhoneDemo } from "./PhoneDemo";

const DEFAULT_TEXT = "See you at nine. I'll bring the playlist.";

/** The hero and the journey under it share one thing: the message the visitor last sent in the demo. */
export function Story() {
  const [sent, setSent] = useState({ count: 0, text: DEFAULT_TEXT });
  const titleRef = useRef<HTMLHeadingElement>(null);

  useLayoutEffect(() => {
    const mm = gsap.matchMedia();
    mm.add("(prefers-reduced-motion: no-preference)", () => {
      // Dimmed, never hidden: the headline is already on screen when this starts.
      const split = SplitText.create(titleRef.current, { type: "words,chars" });
      gsap.from(split.chars, { opacity: 0.14, yPercent: 14, duration: 0.7, ease: "power3.out", stagger: 0.032, onComplete: () => split.revert() });
      return () => split.revert();
    });
    return () => mm.revert();
  }, []);

  // The demo is already on screen beside the button on wide screens, so put the cursor in it.
  const tryDemo = () => {
    if (window.matchMedia("(min-width: 900px)").matches) {
      document.getElementById("demo-input")?.focus({ preventScroll: true });
    }
  };

  return (
    <>
      <section className="ld-hero" aria-labelledby="hero-title">
        <Glow sent={sent.count} />
        <div className="ld-hero__inner">
          <div>
            <h1 id="hero-title" className="ld-hero__title" ref={titleRef}>
              Your people, one quiet place.
            </h1>
            <p className="ld-hero__lede">Messages for the few who matter. No ads, no feed, no noise.</p>
            <div className="ld-hero__actions">
              <ButtonLink href="/sign-in">Get started</ButtonLink>
              <ButtonLink href="#demo" variant="ghost" onClick={tryDemo}>
                Try the demo
              </ButtonLink>
            </div>
            <p className="ld-hero__follow" role="status">
              {sent.count ? <a href="#journey">Sent. Now follow your message down the page</a> : null}
            </p>
          </div>
          <PhoneDemo onSend={(text) => setSent(({ count }) => ({ count: count + 1, text }))} />
        </div>
      </section>
      <Journey text={sent.text} />
    </>
  );
}
