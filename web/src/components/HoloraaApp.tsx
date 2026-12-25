import Link from "next/link";

import { BrandLogo } from "./ui/Brand";
import { ButtonLink } from "./ui/ButtonLink";

/**
 * The public landing page. It describes only what works today and lists the
 * rest as planned. No third-party images, no smooth-scroll takeover, and no
 * animation except the one illustrative thread in the hero.
 */

const WORKS_TODAY: ReadonlyArray<{ title: string; body: string }> = [
  {
    title: "Requests before conversations",
    body: "Someone new can send you one message. It waits as a request until you accept or decline it.",
  },
  {
    title: "Delivered and read, everywhere you are",
    body: "Ticks show when a message arrives and when it is read. Reading it in one place clears it on every device you are signed in on.",
  },
  {
    title: "Picks up where you left off",
    body: "If your connection drops, messages sent while you were away arrive in order when you are back.",
  },
  {
    title: "No password to leak",
    body: "You sign in with a six-digit code sent to your email. Codes expire quickly and stop working after a few wrong tries.",
  },
];

const PLANNED: ReadonlyArray<string> = [
  "Group chats",
  "Photos and voice notes",
  "Spaces for communities",
  "Voice and video calls",
  "A personal room you invite friends into",
];

const PRINCIPLES: ReadonlyArray<{ title: string; body: string }> = [
  { title: "No ads, no data sales", body: "Holoraa is not paid for by your attention or your information." },
  { title: "No ranked feed", body: "Nothing reorders your friends to keep you scrolling. No streaks, no tracking pixels." },
  {
    title: "Honest about security",
    body: "Messages travel over encrypted connections and sessions are checked on every request. Messages are not end-to-end encrypted.",
  },
  { title: "Few features, done well", body: "Something is added only when it makes talking to your people better." },
];

function ReadTicks() {
  return (
    <svg className="lp-ticks" width="18" height="12" viewBox="0 0 18 12" aria-hidden="true">
      <path d="M1 6.5 4.5 10 11 2" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" />
      <path d="M7.5 9.2 8.5 10 15 2" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

export function HoloraaApp() {
  return (
    <div className="lp">
      <header className="lp-nav">
        <Link href="/" className="brand" aria-label="Holoraa home">
          <BrandLogo size={28} />
        </Link>
        <nav aria-label="Main" className="lp-nav__links">
          <a href="#today" className="lp-nav__link">
            What works today
          </a>
          <a href="#principles" className="lp-nav__link">
            Principles
          </a>
          <Link href="/sign-in" className="lp-nav__link">
            Sign in
          </Link>
          <ButtonLink href="/sign-in">
            Get started
          </ButtonLink>
        </nav>
      </header>

      <main id="main">
        <section className="lp-hero" aria-labelledby="hero-title">
          <div className="lp-hero__copy">
            <h1 id="hero-title" className="lp-hero__title">
              Talk with the people who matter. Leave the rest outside.
            </h1>
            <p className="lp-hero__lede">
              Holoraa is private one-to-one messaging with no ads, no feed and no tracking. New people reach you only
              as a request you choose to accept.
            </p>
            <div className="lp-hero__actions">
              <ButtonLink href="/sign-in">Get started</ButtonLink>
              <p className="lp-hero__note">Free while in early access. Works in your browser on phone and desktop.</p>
            </div>
          </div>

          <figure className="lp-thread" aria-labelledby="thread-caption">
            <div className="lp-thread__head" aria-hidden="true">
              <span className="lp-thread__avatar">M</span>
              <span>
                <span className="lp-thread__name">Meera</span>
                <span className="lp-thread__presence">Online</span>
              </span>
            </div>
            <ol className="lp-thread__list" aria-hidden="true">
              <li className="lp-bubble lp-bubble--theirs">Are you around tonight?</li>
              <li className="lp-bubble lp-bubble--mine">
                After nine. Same place as last time?
                <span className="lp-bubble__meta">
                  21:04 <ReadTicks />
                </span>
              </li>
              <li className="lp-bubble lp-bubble--theirs">Perfect. Bring the playlist.</li>
            </ol>
            <figcaption id="thread-caption" className="lp-thread__caption">
              An example conversation. The ticks turn blue when Meera reads your message.
            </figcaption>
          </figure>
        </section>

        <section className="lp-section" id="today" aria-labelledby="today-title">
          <h2 id="today-title" className="lp-section__title">
            What works today
          </h2>
          <ul className="lp-features">
            {WORKS_TODAY.map((item) => (
              <li key={item.title} className="lp-feature">
                <h3>{item.title}</h3>
                <p>{item.body}</p>
              </li>
            ))}
          </ul>
        </section>

        <section className="lp-section lp-section--split" aria-labelledby="planned-title">
          <div>
            <h2 id="planned-title" className="lp-section__title">
              Being built next
            </h2>
            <p className="lp-section__lede">
              None of these are available yet. They arrive one at a time, when each is ready, and this list changes
              when they do.
            </p>
          </div>
          <ul className="lp-planned">
            {PLANNED.map((item) => (
              <li key={item}>
                <span>{item}</span>
                <span className="lp-planned__status">Planned</span>
              </li>
            ))}
          </ul>
        </section>

        <section className="lp-section" id="principles" aria-labelledby="principles-title">
          <h2 id="principles-title" className="lp-section__title">
            What we hold ourselves to
          </h2>
          <ul className="lp-features">
            {PRINCIPLES.map((item) => (
              <li key={item.title} className="lp-feature">
                <h3>{item.title}</h3>
                <p>{item.body}</p>
              </li>
            ))}
          </ul>
        </section>

        <section className="lp-closing" aria-labelledby="closing-title">
          <h2 id="closing-title" className="lp-closing__title">
            Start with one conversation.
          </h2>
          <ButtonLink href="/sign-in">Get started</ButtonLink>
        </section>
      </main>

      <footer className="lp-footer">
        <BrandLogo size={22} />
        <nav aria-label="Footer" className="lp-footer__links">
          <a href="#principles">Principles</a>
          <Link href="/status">System status</Link>
          <Link href="/sign-in">Sign in</Link>
        </nav>
      </footer>
    </div>
  );
}
