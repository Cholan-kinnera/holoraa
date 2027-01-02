"use client";

import Link from "next/link";
import { useEffect, useRef, useState } from "react";

import { useLenis } from "@/lib/lenis";

import { BrandLogo } from "../ui/Brand";
import { ButtonLink } from "../ui/ButtonLink";

const LINKS = [
  { href: "/#demo", label: "Demo" },
  { href: "/#journey", label: "Follow a message" },
  { href: "/#features", label: "What works today" },
  { href: "/privacy", label: "Privacy" },
];

/**
 * Transparent over the hero, a solid bar once the page scrolls. It hides while
 * scrolling down and returns on the way up. The mobile menu is a bottom
 * drawer: a native dialog, which gives focus trapping and Escape for free. Also starts Lenis
 * smooth scrolling for the landing page.
 */
export function Navbar() {
  useLenis(true);
  const [scrolled, setScrolled] = useState(false);
  const [hidden, setHidden] = useState(false);
  const menuRef = useRef<HTMLDialogElement>(null);

  useEffect(() => {
    let last = window.scrollY;
    let frame = 0;
    const onScroll = () => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => {
        const y = window.scrollY;
        setScrolled(y > 24);
        setHidden(y > 240 && y > last);
        last = y;
      });
    };
    onScroll();
    window.addEventListener("scroll", onScroll, { passive: true });
    return () => {
      cancelAnimationFrame(frame);
      window.removeEventListener("scroll", onScroll);
    };
  }, []);

  const classes = ["nav", scrolled && "nav--solid", hidden && "nav--hidden"].filter(Boolean).join(" ");

  return (
    <header className={classes}>
      <Link href="/" className="brand nav__brand" aria-label="Holoraa home">
        <BrandLogo size={28} />
      </Link>
      <nav aria-label="Main" className="nav__links">
        {LINKS.map((link) => (
          <a key={link.href} href={link.href} className="nav__link">
            {link.label}
          </a>
        ))}
      </nav>
      <div className="nav__actions">
        <Link href="/sign-in" className="nav__link nav__signin">
          Sign in
        </Link>
        <ButtonLink href="/sign-in">Get started</ButtonLink>
        <button
          type="button"
          className="nav__menu-btn"
          aria-label="Open menu"
          aria-haspopup="dialog"
          onClick={() => menuRef.current?.showModal()}
        >
          <svg width="22" height="22" viewBox="0 0 24 24" aria-hidden="true">
            <path d="M4 8h16M4 16h16" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" />
          </svg>
        </button>
      </div>

      <dialog
        ref={menuRef}
        className="nav__sheet"
        aria-label="Menu"
        // A tap that lands on the dialog itself is on the dimmed page behind it.
        onClick={(event) => event.target === event.currentTarget && menuRef.current?.close()}
      >
        <div className="nav__drawer">
        <button type="button" className="nav__menu-btn nav__close" aria-label="Close menu" onClick={() => menuRef.current?.close()}>
          <svg width="22" height="22" viewBox="0 0 24 24" aria-hidden="true">
            <path d="M6 6l12 12M18 6 6 18" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" />
          </svg>
        </button>
        <nav aria-label="Mobile">
          {[...LINKS, { href: "/sign-in", label: "Sign in" }].map((link) => (
            <a key={link.label} href={link.href} className="nav__sheet-link" onClick={() => menuRef.current?.close()}>
              {link.label}
            </a>
          ))}
        </nav>
        <ButtonLink href="/sign-in">Get started</ButtonLink>
        </div>
      </dialog>
    </header>
  );
}
