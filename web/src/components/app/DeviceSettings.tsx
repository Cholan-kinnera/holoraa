"use client";

import { useEffect, useState, useSyncExternalStore } from "react";

import { getPushKeyAction } from "@/app/app/messages/actions";
import * as pwa from "@/lib/pwa";

/** The "Notifications" switch, for this device only. */
export function NotificationSwitch({ userId }: { userId: string }) {
  const [on, setOn] = useState(false);
  const [busy, setBusy] = useState(true);
  const [publicKey, setPublicKey] = useState<string | null>(null);
  const [note, setNote] = useState("A heads-up on this device for new messages. It never shows what they say.");

  useEffect(() => {
    async function load() {
      if (!pwa.pushSupported()) {
        setNote(
          pwa.isIos() && !pwa.isStandalone()
            ? "On iPhone and iPad, add Holoraa to your Home Screen first, then open it from there."
            : "This browser doesn’t support notifications.",
        );
        return;
      }
      if (Notification.permission === "denied") {
        setNote("Notifications are blocked. Allow them for Holoraa in your browser or system settings.");
        return;
      }
      const subscription = await pwa.currentSubscription();
      setOn(subscription !== null && Notification.permission === "granted");
      // Fetched ahead, so turning the switch on doesn't wait on the network before subscribing.
      const res = await getPushKeyAction();
      if (res.ok) setPublicKey(res.publicKey);
      else setNote("Notifications aren’t available right now.");
      setBusy(res.ok ? false : subscription === null);
    }
    load().catch(() => setNote("Notifications aren’t available right now."));
  }, []);

  async function change(value: boolean) {
    setBusy(true);
    try {
      if (!value) {
        await pwa.disablePush();
        setOn(false);
      } else if (publicKey) {
        const problem = await pwa.enablePush(publicKey, userId);
        setOn(problem === null);
        if (problem) setNote(problem);
      }
    } catch {
      setNote("Couldn’t change notifications. Try again.");
    }
    setBusy(false);
  }

  return (
    <label className="chat-settings__row">
      <input type="checkbox" checked={on} disabled={busy} onChange={(e) => void change(e.target.checked)} />
      <span>
        <span className="person__name">Notifications</span>
        <span className="person__note" aria-live="polite">
          {note}
        </span>
      </span>
    </label>
  );
}

const none = () => null;

/** An Install button where the browser offers one; on iOS, how to do it by hand. */
export function InstallApp() {
  const prompt = useSyncExternalStore(pwa.subscribeInstallPrompt, pwa.installPrompt, none);
  const [iosHint, setIosHint] = useState(false);

  useEffect(() => {
    const timer = window.setTimeout(() => setIosHint(pwa.isIos() && !pwa.isStandalone()), 0);
    return () => window.clearTimeout(timer);
  }, []);

  if (prompt) {
    return (
      <button type="button" className="btn btn--ghost" onClick={() => void pwa.install()}>
        Install Holoraa
      </button>
    );
  }
  return iosHint ? <p className="muted">To install Holoraa, tap Share, then “Add to Home Screen”.</p> : null;
}
