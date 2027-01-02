"use client";

import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";

const EVERY_MS = 4_000;
const GIVE_UP_MS = 90_000;

/**
 * Shown while the API cannot be reached. It is usually waking from sleep, so the
 * page re-asks the server every few seconds until it answers or a minute and a
 * half passes. The server still decides what is shown, so this fails closed.
 */
export function WakeRetry() {
  const router = useRouter();
  const [waking, setWaking] = useState(true);
  const [round, setRound] = useState(0);

  useEffect(() => {
    if (!waking) return;
    const started = Date.now();
    const timer = setInterval(() => {
      if (Date.now() - started >= GIVE_UP_MS) {
        clearInterval(timer);
        setWaking(false);
        return;
      }
      router.refresh();
    }, EVERY_MS);
    return () => clearInterval(timer);
  }, [router, waking, round]);

  if (waking) {
    return (
      <p className="notice" role="status">
        Waking Holoraa up. This can take up to a minute.
      </p>
    );
  }
  return (
    <p className="notice" role="status">
      Holoraa cannot be reached right now.{" "}
      <button
        type="button"
        className="link-button"
        onClick={() => {
          setWaking(true);
          setRound((r) => r + 1);
        }}
      >
        Try again
      </button>
    </p>
  );
}
