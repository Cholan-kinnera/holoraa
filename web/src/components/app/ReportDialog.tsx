"use client";

import { useEffect, useRef, useState, type FormEvent } from "react";

import { blockUserAction } from "@/app/app/messages/actions";
import { reportUserAction } from "@/app/app/reports/actions";
import { useOptionalMessaging } from "@/lib/messaging/MessagingProvider";
import { REPORT_MESSAGES_MAX, REPORT_NOTE_MAX, REPORT_REASONS, reportable, type ReportReason } from "@/lib/messaging/reports";
import type { UiMessage } from "@/lib/messaging/state";
import { formatFullTimestamp } from "@/lib/time";

import { useNotes } from "./Notes";

/** Reports someone, with the messages of theirs that I choose to show, then offers to block them. */
export function ReportDialog({
  user,
  messages = [],
  picked: first,
  onBlocked,
  onClose,
}: {
  user: { id: string; username: string };
  /** The open chat's messages. */
  messages?: UiMessage[];
  /** The message the report started from. */
  picked?: string;
  onBlocked?: () => void;
  onClose: () => void;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => ref.current?.showModal(), []);
  const close = () => ref.current?.close();
  const messaging = useOptionalMessaging();
  const { reload: reloadNotes } = useNotes();
  // Fixed when it opens, so a new message can't move the list under a finger;
  // one that was deleted meanwhile goes.
  const [opened] = useState(() => reportable(messages, user.id, first));
  const [ticked, setPicked] = useState<string[]>(() => opened.filter((m) => m.id === first).map((m) => m.id));
  const choices = opened.filter((c) => messages.some((m) => m.id === c.id));
  const picked = ticked.filter((id) => choices.some((c) => c.id === id));
  const [reason, setReason] = useState<ReportReason | null>(null);
  const [note, setNote] = useState("");
  const [step, setStep] = useState<"form" | "sent">("form");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const run = async (what: () => Promise<{ ok: true } | { ok: false; message: string }>, done: () => void) => {
    setBusy(true);
    setError(null);
    const res = await what().catch(() => ({ ok: false as const, message: "That didn’t go through. Try again." }));
    setBusy(false);
    if (res.ok) done();
    else setError(res.message);
  };
  const send = (e: FormEvent) => {
    e.preventDefault();
    if (!reason) {
      setError("Choose a reason.");
      return;
    }
    const shown = choices.filter((m) => picked.includes(m.id)).map(({ id, text }) => ({ id, text }));
    void run(() => reportUserAction(user.username, { reason, note: note.trim(), messages: shown }), () => setStep("sent"));
  };
  const block = () =>
    void run(
      () => blockUserAction(user.username),
      () => {
        void messaging?.refreshConversations();
        void reloadNotes();
        onBlocked?.();
        close();
      },
    );

  return (
    <dialog ref={ref} className="chat-details" aria-labelledby="report-title" onClose={onClose}>
      <div className="chat-details__body">
        <header>
          <h2 id="report-title">{step === "sent" ? "Report sent" : "Report"}</h2>
          <button type="button" className="btn btn--ghost" onClick={close}>
            {step === "sent" ? "Done" : "Cancel"}
          </button>
        </header>
        {step === "sent" ? (
          <div className="report-form" role="status">
            <p>Thank you. Holoraa will read it. @{user.username} isn&apos;t told about this.</p>
            <p>You can also block them, so they can&apos;t message or call you.</p>
            {error && <p className="chat-look__error">{error}</p>}
            <button type="button" className="btn btn--danger" autoFocus disabled={busy} onClick={block}>
              {busy ? "Blocking…" : `Block @${user.username}`}
            </button>
          </div>
        ) : (
          <form className="report-form" onSubmit={send}>
            <p>@{user.username} isn&apos;t told that you reported them.</p>
            <fieldset>
              <legend>What is wrong?</legend>
              {(Object.keys(REPORT_REASONS) as ReportReason[]).map((r) => (
                <label key={r}>
                  <input
                    type="radio"
                    name="reason"
                    checked={reason === r}
                    onChange={() => {
                      setReason(r);
                      setError(null);
                    }}
                  />
                  {REPORT_REASONS[r]}
                </label>
              ))}
            </fieldset>
            {choices.length > 0 && (
              <fieldset>
                <legend>Show their messages (optional, up to {REPORT_MESSAGES_MAX})</legend>
                <p className="report-form__warn" id="report-warning">
                  Your chat is end-to-end encrypted. Holoraa will be able to read the messages you tick here, and nothing
                  else. Photos and voice notes are not included.
                </p>
                <div className="report-form__messages">
                  {choices.map((m) => {
                    const on = picked.includes(m.id);
                    return (
                      <label key={m.id}>
                        <input
                          type="checkbox"
                          aria-describedby="report-warning"
                          checked={on}
                          disabled={!on && picked.length >= REPORT_MESSAGES_MAX}
                          onChange={() => setPicked(on ? picked.filter((id) => id !== m.id) : [...picked, m.id])}
                        />
                        <span>
                          <span className="report-form__text">{m.text}</span>
                          <span className="muted">{formatFullTimestamp(m.createdAt)}</span>
                        </span>
                      </label>
                    );
                  })}
                </div>
              </fieldset>
            )}
            <label className="report-form__note">
              Anything else? (optional)
              <textarea className="textarea" rows={3} maxLength={REPORT_NOTE_MAX} value={note} onChange={(e) => setNote(e.target.value)} />
            </label>
            {error && (
              <p className="chat-look__error" role="alert">
                {error}
              </p>
            )}
            <button type="submit" className="btn btn--primary" disabled={busy}>
              {busy ? "Sending…" : "Send report"}
            </button>
          </form>
        )}
      </div>
    </dialog>
  );
}
