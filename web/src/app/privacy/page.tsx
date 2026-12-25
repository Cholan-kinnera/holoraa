import type { Metadata } from "next";

import { Footer } from "@/components/landing/Footer";
import { Navbar } from "@/components/landing/Navbar";

export const metadata: Metadata = {
  title: "Privacy",
  description: "What Holoraa stores, why, and what it never does with your data.",
};

// Dynamic so the CSP nonce applies, like the landing page.
export const dynamic = "force-dynamic";

// TODO(owner): this summary follows docs/security/PRIVACY_AND_COMPLIANCE.md, which
// has not been reviewed by counsel. Add the contact address once it is decided.
export default function PrivacyPage() {
  return (
    <div className="lp">
      <a className="skip-link" href="#main">
        Skip to content
      </a>
      <Navbar />
      <main id="main" className="legal">
        <h1>Privacy</h1>
        <p>A plain summary of what Holoraa stores and why. It describes the service as it works today.</p>
        <p className="notice" role="note">
          Early access: this summary is a draft and has not had legal review yet.
        </p>

        <h2>What we store</h2>
        <ul>
          <li>Your email address, to send you sign-in codes.</li>
          <li>Your profile: username, display name and anything else you add to it.</li>
          <li>Your messages and conversations, so they can be delivered to the people you talk to.</li>
          <li>One session cookie that keeps you signed in. It cannot be read by scripts on the page.</li>
        </ul>

        <h2>What we protect</h2>
        <ul>
          <li>Sign-in codes are stored only as keyed hashes and expire after ten minutes.</li>
          <li>IP addresses are used only for rate limits and are stored only as keyed hashes.</li>
          <li>Everything travels over encrypted connections (HTTPS).</li>
          <li>
            Messages are not end-to-end encrypted. They are stored on our servers so they can reach you on every
            device.
          </li>
        </ul>

        <h2>Deleting things</h2>
        <ul>
          <li>
            You can delete any message you sent, for both people. It is removed from our database, not hidden.
          </li>
          <li>
            You can delete your account from your profile. That removes your profile, email address, sessions, and every
            conversation you are part of, for both people.
          </li>
          <li>Delivery records that can contain message text are removed within an hour of delivery.</li>
          <li>Database backups kept by our host may hold deleted data until they expire.</li>
        </ul>

        <h2>What we never do</h2>
        <ul>
          <li>No ads, and no selling or sharing your data for advertising.</li>
          <li>No tracking pixels, analytics scripts or third-party content on our pages.</li>
          <li>No ranked feed built to keep you scrolling.</li>
        </ul>

        <h2>Who helps us run Holoraa</h2>
        <ul>
          <li>Render hosts the app and API.</li>
          <li>Neon hosts the database.</li>
          <li>Resend delivers sign-in emails, so it sees your email address and the code.</li>
        </ul>
      </main>
      <Footer />
    </div>
  );
}
