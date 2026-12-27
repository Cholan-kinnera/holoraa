"use client";

import { useEffect, useRef, useState } from "react";

import { MAX_VOICE_SECS, startRecording, type Media, type Recording } from "@/lib/messaging/media";
import { clock } from "@/lib/messaging/reply";

/** Takes the composer's place while a voice note is recorded. */
export function VoiceRecorder({ onDone, onSend }: { onDone: (problem?: string) => void; onSend: (media: Media) => void }) {
  const recording = useRef<Recording | null>(null);
  const [started, setStarted] = useState<number | null>(null);
  const [secs, setSecs] = useState(0);
  const [busy, setBusy] = useState(false);
  const [full, setFull] = useState(false);
  const done = useRef(onDone);
  useEffect(() => {
    done.current = onDone;
  });

  // Leaving the chat, or anything else that removes this, frees the microphone.
  useEffect(() => {
    let live = true;
    startRecording().then(
      (r) => {
        if (!live) return r.cancel();
        recording.current = r;
        setStarted(Date.now());
      },
      (err: Error) => live && done.current(err.message),
    );
    return () => {
      live = false;
      recording.current?.cancel();
    };
  }, []);

  const send = async () => {
    if (!recording.current || busy) return;
    setBusy(true);
    try {
      onSend(await recording.current.finish());
      onDone();
    } catch (err) {
      onDone(err instanceof Error ? err.message : "Couldn’t record that. Try again.");
    }
  };
  useEffect(() => {
    if (started === null || busy || full) return;
    const timer = window.setInterval(() => {
      const now = (Date.now() - started) / 1000;
      setSecs(now);
      if (now < MAX_VOICE_SECS) return;
      // Nothing is sent without a tap.
      recording.current?.stop();
      setFull(true);
    }, 250);
    return () => window.clearInterval(timer);
  }, [started, busy, full]);

  return (
    <div className="composer thread__composer recorder" role="group" aria-label="Voice note">
      <button type="button" className="btn btn--ghost" autoFocus disabled={busy} onClick={() => onDone()}>
        Cancel
      </button>
      <span className="recorder__state" role="status">
        {started !== null && !full && <span className="recorder__dot" aria-hidden="true" />}
        {started === null ? "Waiting for the microphone…" : busy ? "Sending…" : full ? "5 minutes is the limit" : "Recording"}
      </span>
      <span className="recorder__time">{clock(secs)}</span>
      <button type="button" className="btn btn--primary composer__send" aria-label="Send voice note" title="Send" disabled={started === null || busy} onClick={() => void send()}>
        <svg viewBox="0 0 20 20" width="18" height="18" aria-hidden="true" focusable="false">
          <path d="M3.4 9.2 16.1 3.6c.6-.3 1.2.3.9.9l-5.6 12.7c-.3.6-1.1.6-1.3-.1l-1.4-4.6-4.6-1.4c-.7-.2-.7-1-.1-1.3Z" fill="currentColor" />
        </svg>
      </button>
    </div>
  );
}
