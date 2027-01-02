import type { Metadata, Viewport } from "next";

import { HoloraaApp } from "@/components/HoloraaApp";
import { MotionRoot } from "@/components/ui/MotionRoot";
import { wakeApi } from "@/lib/api/client";

export const metadata: Metadata = {
  title: "Holoraa: private messaging for the people who matter",
  description: "Encrypted chats, groups and calls for the people you actually talk to. No ads, no feed and no tracking. New people reach you only as a request you accept.",
};

// Dynamic so every request gets its own CSP nonce. A prerendered page would have
// inline scripts without a nonce, and the strict script-src would block them.
export const dynamic = "force-dynamic";

// The landing page is always dark, whatever theme the app uses.
export const viewport: Viewport = { themeColor: "#0b0d17" };

export default function LandingPage() {
  wakeApi(); // visitors often sign in next; start a cold API now
  return (
    <MotionRoot>
      <a className="skip-link" href="#main">
        Skip to content
      </a>
      <HoloraaApp />
    </MotionRoot>
  );
}
