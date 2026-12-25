"use client";

import { useLayoutEffect, useRef } from "react";

import { StatusTick } from "@/app/app/c/[conversationId]/MessageList";
import { gsap } from "@/lib/gsap";

import { Avatar } from "../ui/Avatar";

/**
 * Three small scenes, each showing one thing Holoraa already does. They loop
 * while on screen. Without motion they show their resting state, which still
 * reads on its own.
 */
export function Moments() {
  const ref = useRef<HTMLElement>(null);

  useLayoutEffect(() => {
    const root = ref.current;
    if (!root) {
      return;
    }
    const q = gsap.utils.selector(root);
    const mm = gsap.matchMedia();
    mm.add("(prefers-reduced-motion: no-preference)", () => {
      const loop = (trigger: Element | undefined) =>
        gsap.timeline({
          repeat: -1,
          repeatDelay: 1.6,
          scrollTrigger: { trigger, start: "top 85%", end: "bottom 15%", toggleActions: "play pause resume pause" },
        });

      loop(q(".mo-request")[0])
        .to(q(".mo-request .mo-accept"), { scale: 0.94, duration: 0.15, delay: 1.2 })
        .to(q(".mo-request .mo-accept"), { scale: 1, duration: 0.2 })
        .to(q(".mo-request .mo-card"), { y: -14, opacity: 0, duration: 0.4, ease: "power2.in" })
        .fromTo(q(".mo-request .mo-chat"), { y: 14, opacity: 0 }, { y: 0, opacity: 1, duration: 0.5, ease: "power3.out" })
        .to({}, { duration: 2.4 })
        .to(q(".mo-request .mo-chat"), { opacity: 0, duration: 0.3 })
        .to(q(".mo-request .mo-card"), { y: 0, opacity: 1, duration: 0.4 });

      loop(q(".mo-sync")[0])
        .to(q(".mo-sync .mo-row--tap"), { backgroundColor: "rgba(124, 140, 255, 0.16)", duration: 0.25, delay: 1 })
        .to(q(".mo-sync .mo-badge"), { scale: 0, opacity: 0, duration: 0.35, ease: "back.in(2)" }, "+=0.2")
        .to(q(".mo-sync .mo-row--tap"), { backgroundColor: "rgba(124, 140, 255, 0)", duration: 0.4 }, "+=0.2")
        .to({}, { duration: 2 })
        .to(q(".mo-sync .mo-badge"), { scale: 1, opacity: 1, duration: 0.3 });

      loop(q(".mo-offline")[0])
        .set(q(".mo-offline .mo-bubble"), { opacity: 0, y: 10 })
        .set(q(".mo-offline .mo-banner--off"), { opacity: 1 })
        .set(q(".mo-offline .mo-banner--on"), { opacity: 0 })
        .to(q(".mo-offline .mo-banner--off"), { opacity: 0, duration: 0.3, delay: 1.6 })
        .to(q(".mo-offline .mo-banner--on"), { opacity: 1, duration: 0.3 }, "<")
        .to(q(".mo-offline .mo-bubble"), { opacity: 1, y: 0, stagger: 0.35, duration: 0.4, ease: "power3.out" })
        .to({}, { duration: 2.2 });
    });
    return () => mm.revert();
  }, []);

  return (
    <section className="lp-section mo" ref={ref} aria-labelledby="moments-title">
      <h2 id="moments-title" className="lp-section__title">
        Small things, done properly.
      </h2>
      <ul className="mo-grid">
        <li className="mo-item">
          <div className="mo-scene mo-request" aria-hidden="true">
            <div className="mo-card">
              <Avatar src="/people/zayn.webp" alt="Zayn" size="sm" />
              <p>
                <strong>Zayn</strong> wants to message you
              </p>
              <span className="mo-actions">
                <span className="mo-decline">Decline</span>
                <span className="mo-accept">Accept</span>
              </span>
            </div>
            <div className="mo-chat">
              <p className="mo-bubble mo-bubble--theirs">Hey! Devika gave me your handle.</p>
            </div>
          </div>
          <h3>Ask first</h3>
          <p>New people arrive as a request. Nothing reaches your chats until you accept.</p>
        </li>

        <li className="mo-item">
          <div className="mo-scene mo-sync" aria-hidden="true">
            <div className="mo-device mo-device--phone">
              <div className="mo-row mo-row--tap">
                <Avatar src="/people/aanya.webp" alt="Aanya" size="xs" />
                <span>Aanya</span>
                <span className="mo-badge">2</span>
              </div>
            </div>
            <div className="mo-device mo-device--laptop">
              <div className="mo-row">
                <Avatar src="/people/aanya.webp" alt="Aanya" size="xs" />
                <span>Aanya</span>
                <span className="mo-badge">2</span>
              </div>
            </div>
          </div>
          <h3>Read once, read everywhere</h3>
          <p>Open a chat on your phone and your laptop catches up at the same moment.</p>
        </li>

        <li className="mo-item">
          <div className="mo-scene mo-offline" aria-hidden="true">
            <p className="mo-banner mo-banner--off">Offline. Reconnecting…</p>
            <p className="mo-banner mo-banner--on">Back online</p>
            <p className="mo-bubble mo-bubble--theirs">Running late, ten minutes</p>
            <p className="mo-bubble mo-bubble--theirs">Actually, five</p>
            <p className="mo-bubble mo-bubble--mine">
              No rush <StatusTick status="read" />
            </p>
          </div>
          <h3>Nothing lost offline</h3>
          <p>Messages sent while you were away arrive in order when you are back.</p>
        </li>
      </ul>
    </section>
  );
}
