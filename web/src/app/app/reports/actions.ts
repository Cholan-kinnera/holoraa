"use server";

import { revalidatePath } from "next/cache";

import { currentCookieHeader, getSession, requestContext } from "@/lib/auth/server";
import { validateUsername } from "@/lib/auth/validation";
import { reportUser, resolveReport, setReportedSuspended, type FlowResult } from "@/lib/messaging/flows";
import { validateReport, validateUuid } from "@/lib/messaging/validation";
import type { ReportInput } from "@/lib/messaging/reports";

async function writer() {
  const context = await requestContext();
  if (!context.ok) return { ok: false as const, message: context.message };
  const session = await getSession();
  if (session.state !== "signed-in") {
    return { ok: false as const, message: "Your session has ended. Sign in again to continue.", expired: true };
  }
  return {
    ok: true as const,
    client: context.client,
    auth: { origin: context.origin, cookieHeader: await currentCookieHeader(), csrfToken: session.csrfToken },
  };
}

/** Sends a report about someone. They are never told. */
export async function reportUserAction(username: string, report: ReportInput): Promise<FlowResult> {
  const problem = validateUsername(username) ?? validateReport(report);
  if (problem) return { ok: false, message: problem };
  const to = await writer();
  if (!to.ok) return to;
  const { reason, note, messages } = report;
  return reportUser(to.client, {
    ...to.auth,
    username,
    report: { reason, note, messages: messages.map(({ id, text }) => ({ id, text })) },
  });
}

/** The owner has dealt with a report. */
export async function resolveReportAction(id: string): Promise<FlowResult> {
  const problem = validateUuid(id, "report");
  if (problem) return { ok: false, message: problem };
  const to = await writer();
  if (!to.ok) return to;
  const res = await resolveReport(to.client, { ...to.auth, id });
  if (res.ok) revalidatePath("/app/reports");
  return res;
}

/** Suspends the reported account, or lets it sign in again. */
export async function suspendReportedAction(id: string, suspend: boolean): Promise<FlowResult> {
  const problem = validateUuid(id, "report");
  if (problem || typeof suspend !== "boolean") return { ok: false, message: problem ?? "That isn’t valid." };
  const to = await writer();
  if (!to.ok) return to;
  const res = await setReportedSuspended(to.client, { ...to.auth, id, suspend });
  if (res.ok) revalidatePath("/app/reports");
  return res;
}
