import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";

import LandingPage from "@/app/page";

// Rendered once: the page is server-rendered markup, and these checks read it as
// a browser without JavaScript would receive it.
const html = renderToStaticMarkup(<LandingPage />);

describe("landing page markup", () => {
  it("has no inline style attributes, so the nonce-only style-src policy holds", () => {
    expect(html).not.toMatch(/\sstyle="/);
  });

  it("has exactly one level-one heading inside the main landmark", () => {
    expect(html.match(/<h1[\s>]/g)).toHaveLength(1);
    expect(html).toMatch(/<main id="main"[^>]*>[\s\S]*<h1[\s>]/);
  });

  it("starts with a skip link to the main landmark", () => {
    expect(html).toContain('<a class="skip-link" href="#main">Skip to content</a>');
  });

  it("labels the demo and the example people honestly", () => {
    expect(html).toContain("Demo. Try sending Meera a message. Nothing you type leaves your browser.");
    expect(html).toContain("Example chats. Stock photos, invented names.");
  });

  it("marks every unbuilt feature as planned and links encryption claims to the privacy page", () => {
    expect(html).toContain("None of these are available yet.");
    expect(html.match(/>Planned</g)?.length).toBe(5);
    expect(html).toContain("Direct messages are already end-to-end");
    expect(html).toContain('href="/privacy"');
  });

  it("loads nothing from third-party hosts and serves every image itself", () => {
    expect(html).not.toMatch(/(src|href)="https?:\/\//);
    expect(html).not.toMatch(/unsplash|holoraa\.app/i);
    const images = [...html.matchAll(/<img[^>]*src="([^"]+)"/g)].map((m) => m[1]);
    expect(images.length).toBeGreaterThan(0);
    for (const src of images) {
      expect(src).toMatch(/^\/(people|brand)\//);
    }
  });

  it("only links to routes that exist", () => {
    const known = new Set(["/", "/#demo", "/#next", "/status", "/sign-in", "/privacy"]);
    for (const [, href] of html.matchAll(/<a [^>]*href="([^"#][^"]*)"/g)) {
      expect(known, `unknown link ${href}`).toContain(href);
    }
  });

  it("does not invent social proof: no testimonials, logos, or user counts", () => {
    expect(html).not.toMatch(/testimonial|trusted by|users love|\d[\d,]*\+? (users|members|people)/i);
  });

  it("does not mention competitors", () => {
    expect(html).not.toMatch(/discord|slack|whatsapp|telegram|instagram|facebook|tiktok|signal/i);
  });

  it("points every in-page hash link at an element that exists", () => {
    const hashes = [...html.matchAll(/href="#([^"]+)"/g)].map((match) => match[1]);
    expect(hashes.length).toBeGreaterThan(0);
    for (const id of new Set(hashes)) {
      expect(html, `missing target #${id}`).toContain(`id="${id}"`);
    }
  });

  it("links to the status and privacy pages, and no link is empty", () => {
    expect(html).toContain('href="/status"');
    expect(html).toContain('href="/privacy"');
    expect(html).not.toMatch(/href=""|href="#"/);
  });
});
