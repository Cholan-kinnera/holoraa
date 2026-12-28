"use client";

import { useState } from "react";

import { resolveReportAction, suspendReportedAction } from "@/app/app/reports/actions";
import { REPORT_REASONS, type Report } from "@/lib/messaging/reports";
import { formatFullTimestamp } from "@/lib/time";

import { useOpenProfile } from "./OpenProfile";

/** Every report, open ones first. Only the owner's account gets here. */
export function ReportList({ reports }: { reports: Report[] }) {
  if (reports.length === 0) return <p className="muted">No reports. They are deleted after 90 days.</p>;
  return (
    <>
      <p className="muted">
        Messages are shown as the reporter gave them. They were encrypted, so we can&apos;t check the wording. Reports
        are deleted after 90 days.
      </p>
      <ul className="page__list">
        {reports.map((r) => (
          <ReportCard key={r.id} report={r} />
        ))}
      </ul>
    </>
  );
}

function ReportCard({ report: r }: { report: Report }) {
  const openProfile = useOpenProfile();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [asking, setAsking] = useState(false);

  const run = async (change: () => Promise<{ ok: true } | { ok: false; message: string }>) => {
    setBusy(true);
    const res = await change().catch(() => ({ ok: false as const, message: "Couldn’t save that. Try again." }));
    setBusy(false);
    setAsking(false);
    setError(res.ok ? null : res.message);
  };

  return (
    <li className={r.resolvedAt ? "report report--done" : "report"}>
      <h2 className="report__reason">{REPORT_REASONS[r.reason]}</h2>
      <p>
        About{" "}
        {r.accountDeleted ? (
          `@${r.reportedUsername} (account deleted)`
        ) : (
          <button type="button" className="link-button" onClick={() => openProfile(r.reportedUsername)}>
            @{r.reportedUsername}
          </button>
        )}
        , from {r.reporterUsername ? `@${r.reporterUsername}` : "a deleted account"}
      </p>
      <p className="muted">
        <time dateTime={r.createdAt} suppressHydrationWarning>
          {formatFullTimestamp(r.createdAt)}
        </time>
      </p>
      {r.note && <p className="report__note">{r.note}</p>}
      {r.messages.length > 0 && (
        <ul className="report__messages" aria-label="Messages from the reporter">
          {r.messages.map((m, i) => (
            <li key={i}>
              <span className="muted" suppressHydrationWarning>
                {formatFullTimestamp(m.sentAt)}
              </span>
              {m.text}
            </li>
          ))}
        </ul>
      )}
      {error && (
        <p className="alert" role="alert">
          {error}
        </p>
      )}
      {r.suspended && <p className="msg-note msg-note--warn">This account is suspended</p>}
      {asking && (
        <p>Sign @{r.reportedUsername} out everywhere and stop them signing in? You can undo this.</p>
      )}
      <div className="report__actions">
        {r.resolvedAt ? (
          <span className="muted">Handled</span>
        ) : (
          <button type="button" className="btn btn--ghost btn--sm" disabled={busy} onClick={() => void run(() => resolveReportAction(r.id))}>
            Mark as handled
          </button>
        )}
        {r.accountDeleted ? null : r.suspended ? (
          <button type="button" className="btn btn--ghost btn--sm" disabled={busy} onClick={() => void run(() => suspendReportedAction(r.id, false))}>
            Unsuspend
          </button>
        ) : asking ? (
          <>
            <button type="button" className="btn btn--danger btn--sm" disabled={busy} onClick={() => void run(() => suspendReportedAction(r.id, true))}>
              Yes, suspend
            </button>
            <button type="button" className="btn btn--ghost btn--sm" disabled={busy} onClick={() => setAsking(false)}>
              Cancel
            </button>
          </>
        ) : (
          <button type="button" className="btn btn--ghost btn--sm" disabled={busy} onClick={() => setAsking(true)}>
            Suspend account
          </button>
        )}
      </div>
    </li>
  );
}
