"use server";

import { currentCookieHeader, getSession, readOnlyContext, requestContext } from "@/lib/auth/server";
import { attempt, MESSAGES, requestHeaders, type FlowFailure, type FlowResult } from "@/lib/messaging/flows";
import type { Group } from "@/lib/messaging/groups";
import { validateEnvelope, validateUuid } from "@/lib/messaging/validation";
import type { components } from "@/lib/api/schema";

type SignedRoster = components["schemas"]["SignedRoster"];
/** `stale`: someone else changed the group first. */
type WriteResult = { ok: true } | (FlowFailure & { stale?: boolean });

function failure(status: number, error: unknown): FlowFailure {
  if (status === 401) return { ok: false, message: MESSAGES.sessionExpired, expired: true };
  if (status === 429) return { ok: false, message: MESSAGES.rateLimited };
  const detail = (error as { detail?: unknown } | undefined)?.detail;
  return { ok: false, message: typeof detail === "string" && detail ? detail : MESSAGES.generic };
}

export async function getGroupsAction(): Promise<FlowResult<{ groups: Group[] }>> {
  const context = await readOnlyContext();
  if (!context.ok) return { ok: false, message: context.message };
  const cookie = await currentCookieHeader();
  return attempt<{ groups: Group[] }>(async () => {
    const { data, error, response } = await context.client.GET("/v1/groups", { headers: requestHeaders(cookie) });
    return response.status === 200 && data ? { ok: true, groups: data.groups } : failure(response.status, error);
  });
}

export async function getGroupAction(id: string): Promise<FlowResult<{ group: Group }>> {
  const invalid = validateUuid(id, "group ID");
  if (invalid) return { ok: false, message: invalid };
  const context = await readOnlyContext();
  if (!context.ok) return { ok: false, message: context.message };
  const cookie = await currentCookieHeader();
  return attempt<{ group: Group }>(async () => {
    const { data, error, response } = await context.client.GET("/v1/groups/{id}", {
      headers: requestHeaders(cookie),
      params: { path: { id } },
    });
    return response.status === 200 && data ? { ok: true, group: data } : failure(response.status, error);
  });
}

export async function getGroupRostersAction(id: string, after: number): Promise<FlowResult<{ rosters: SignedRoster[] }>> {
  const invalid = validateUuid(id, "group ID");
  if (invalid || !Number.isSafeInteger(after) || after < 0) return { ok: false, message: invalid ?? "That isn't a list number." };
  const context = await readOnlyContext();
  if (!context.ok) return { ok: false, message: context.message };
  const cookie = await currentCookieHeader();
  return attempt<{ rosters: SignedRoster[] }>(async () => {
    const { data, error, response } = await context.client.GET("/v1/groups/{id}/rosters", {
      headers: requestHeaders(cookie),
      params: { path: { id }, query: { after } },
    });
    return response.status === 200 && data ? { ok: true, rosters: data.rosters } : failure(response.status, error);
  });
}

type Write = { origin: string; cookie: string | null; csrf: string; context: Extract<Awaited<ReturnType<typeof requestContext>>, { ok: true }> };

async function write(id: string, call: (w: Write) => Promise<{ response: Response; error?: unknown }>): Promise<WriteResult> {
  const invalid = validateUuid(id, "group ID");
  if (invalid) return { ok: false, message: invalid };
  const context = await requestContext();
  if (!context.ok) return { ok: false, message: context.message };
  const session = await getSession();
  if (session.state !== "signed-in") return { ok: false, message: MESSAGES.sessionExpired, expired: true };
  const cookie = await currentCookieHeader();
  try {
    const { response, error } = await call({ origin: context.origin, cookie, csrf: session.csrfToken, context });
    if (response.status === 204) return { ok: true };
    return { ...failure(response.status, error), stale: response.status === 409 };
  } catch {
    return { ok: false, message: MESSAGES.unavailable };
  }
}

export async function publishGroupRosterAction(id: string, roster: SignedRoster): Promise<WriteResult> {
  if (typeof roster?.body !== "string" || roster.body.length > 4096 || typeof roster.signature !== "string" || typeof roster.identityKey !== "string") {
    return { ok: false, message: "That member list isn't valid." };
  }
  const { body, signature, identityKey } = roster;
  return write(id, (w) =>
    w.context.client.POST("/v1/groups/{id}/rosters", {
      headers: requestHeaders(w.cookie, w.origin, w.csrf),
      params: { path: { id } },
      body: { body, signature, identityKey },
    }),
  );
}

export async function setGroupCardAction(
  id: string,
  card: { clientId: string; replaces: string | null; content: string },
): Promise<WriteResult> {
  const invalid = validateUuid(card?.clientId, "card ID") ?? (card.replaces === null ? null : validateUuid(card.replaces, "card ID")) ?? validateEnvelope(card.content);
  if (invalid) return { ok: false, message: invalid };
  const { clientId, replaces, content } = card;
  return write(id, (w) =>
    w.context.client.PUT("/v1/groups/{id}/card", {
      headers: requestHeaders(w.cookie, w.origin, w.csrf),
      params: { path: { id } },
      body: { clientId, replaces, content },
    }),
  );
}

export async function joinGroupAction(id: string): Promise<WriteResult> {
  return write(id, (w) =>
    w.context.client.POST("/v1/groups/{id}/join", { headers: requestHeaders(w.cookie, w.origin, w.csrf), params: { path: { id } } }),
  );
}

export async function leaveGroupAction(id: string): Promise<WriteResult> {
  return write(id, (w) =>
    w.context.client.POST("/v1/groups/{id}/leave", { headers: requestHeaders(w.cookie, w.origin, w.csrf), params: { path: { id } } }),
  );
}
