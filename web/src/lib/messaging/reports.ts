import { peek } from "@/lib/e2e/client";

import type { components } from "@/lib/api/schema";
import { parseBody } from "./reply";
import type { UiMessage } from "./state";

export type ReportReason = components["schemas"]["ReportReason"];
export type Report = components["schemas"]["Report"];
export type ReportInput = components["schemas"]["ReportRequest"];

export const REPORT_REASONS: Record<ReportReason, string> = {
  harassment: "Harassment or bullying",
  spam: "Spam or a scam",
  sexual: "Unwanted sexual content",
  violence: "Threats or violence",
  underage: "They may be under age",
  impersonation: "Pretending to be someone else",
  other: "Something else",
};

export const REPORT_NOTE_MAX = 500;
export const REPORT_MESSAGES_MAX = 5;

/** What someone sent me that this browser can read, newest first: the only messages I can show in a
 * report. The newest 30, and `picked` however old it is. */
export function reportable(messages: UiMessage[], from: string, picked?: string): { id: string; text: string; createdAt: string }[] {
  return messages
    .filter((m) => m.senderId === from && !m.isOptimistic && m.sequenceNum > 0)
    .filter((m, i, all) => i >= all.length - 30 || m.id === picked)
    .reverse()
    .flatMap((m) => {
      const d = peek(m);
      const text = d && d.kind !== "unavailable" ? parseBody(d.text).text.replaceAll("\0", "").slice(0, 4000).trim() : "";
      return text ? [{ id: m.id, text, createdAt: m.createdAt }] : [];
    });
}
