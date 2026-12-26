"use client";

import { useEffect, useId, useState } from "react";

import { acceptPeerKeys, onKeyChange, peerKeys, type PeerKeys } from "@/lib/e2e/client";

/**
 * The lock in the chat header. Opens the encryption details for this chat, and
 * opens by itself when the other person's devices changed since last time.
 */
export function Encryption({
  conversationId,
  peerId,
  peerName,
  open,
  onOpenChange: setOpen,
}: {
  conversationId: string;
  peerId: string;
  peerName: string;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const [keys, setKeys] = useState<PeerKeys | null>(null);
  const [failed, setFailed] = useState(false);
  // The digits are only needed when checking, or when something changed.
  const [verifying, setVerifying] = useState(false);
  const panelId = useId();
  const [recheck, setRecheck] = useState(0);

  // A send stopped because the keys changed: look again and open the panel.
  useEffect(
    () => onKeyChange((id) => id === conversationId && setRecheck((n) => n + 1)),
    [conversationId],
  );

  useEffect(() => {
    let live = true;
    peerKeys(conversationId, peerId)
      .then((k) => {
        if (!live) return;
        setKeys(k);
        if (k.changed) setOpen(true);
      })
      .catch(() => live && setFailed(true));
    return () => {
      live = false;
    };
  }, [conversationId, peerId, recheck, setOpen]);

  const acknowledge = async () => {
    if (keys) await acceptPeerKeys(peerId, keys.theirKeys).catch(() => {});
    setKeys((k) => (k ? { ...k, changed: false } : k));
    setOpen(false);
  };

  return (
    <div className="e2e">
      <button
        type="button"
        className={`e2e__lock${keys?.changed ? " e2e__lock--warn" : ""}`}
        aria-expanded={open}
        aria-controls={panelId}
        onClick={() => setOpen(!open)}
        title="End-to-end encrypted"
      >
        <svg viewBox="0 0 16 16" width="14" height="14" aria-hidden="true" focusable="false">
          <rect x="3" y="7" width="10" height="7" rx="1.5" fill="none" stroke="currentColor" strokeWidth="1.4" />
          <path d="M5.5 7V5a2.5 2.5 0 0 1 5 0v2" fill="none" stroke="currentColor" strokeWidth="1.4" />
        </svg>
        <span>Encrypted</span>
      </button>
      {open && (
        <div id={panelId} className="e2e__panel" role="region" aria-label="Encryption details">
          {keys?.changed && (
            <p className="e2e__changed" role="alert">
              {peerName}&apos;s devices changed since you last checked. If you didn&apos;t expect a new device,
              compare the code below with them before sending anything sensitive.
            </p>
          )}
          <p>
            Messages here are end-to-end encrypted. Only your devices and {peerName}&apos;s can read them, not
            Holoraa.
          </p>
          {failed ? (
            <p className="muted">The security code couldn&apos;t be loaded. Try again in a moment.</p>
          ) : keys === null ? null : keys.peerDeviceCount === 0 ? (
            <p className="muted">{peerName} hasn&apos;t set up encryption yet. They will when they next open Holoraa.</p>
          ) : keys.changed || verifying ? (
            <>
              <p className="e2e__number" aria-label="Security code">
                {keys.safetyNumber}
              </p>
              <p className="muted">
                Compare this code with {peerName} in person or on a call. If both match, nobody is reading
                along. It changes when either of you adds a device.
              </p>
            </>
          ) : (
            <button type="button" className="link-button" onClick={() => setVerifying(true)}>
              Verify security code
            </button>
          )}
          <div className="e2e__actions">
            {keys?.changed ? (
              <button type="button" className="btn btn--primary" onClick={() => void acknowledge()}>
                I&apos;ve checked
              </button>
            ) : (
              <button type="button" className="btn btn--ghost" onClick={() => {
                setVerifying(false);
                setOpen(false);
              }}>
                Close
              </button>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
