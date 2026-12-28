import type { ApiClient } from "@/lib/api/client";
import type { components, paths } from "@/lib/api/schema";

import { parseSetCookie, type AppliedCookie } from "./cookies";

/**
 * Sign-in, session, and profile operations against the API. Each function takes
 * the client, so tests can supply a fake. Every failure becomes a fixed message.
 * Raw API text and network errors are never shown to the user.
 */

export type User = components["schemas"]["User"];

export type SessionState =
  | { state: "signed-in"; user: User; csrfToken: string; hasPassword: boolean; canSetPassword: boolean }
  | { state: "signed-out" }
  | { state: "expired" }
  | { state: "unavailable" };

export interface ProfileValues {
  username?: string;
  displayName?: string;
  bio?: string | null;
  /** Omitted leaves the picture unchanged. */
  avatarUrl?: string | null;
}

export type FlowFailure = { ok: false; message: string; expired?: boolean };
export type FlowResult<T = void> =
  | (T extends void ? { ok: true } : { ok: true } & T)
  | FlowFailure;

const UNAVAILABLE = "Holoraa cannot be reached right now. Try again shortly.";
const REFUSED = "This request was refused. Reload the page and try again.";
const GENERIC = "Something went wrong. Try again.";

export const MESSAGES = {
  unavailable: UNAVAILABLE,
  send: {
    400: "Enter a valid email address.",
    403: REFUSED,
    429: "Too many codes requested. Wait a few minutes and try again.",
    503: "The code could not be sent, so nothing was recorded. Try again shortly.",
  },
  verify: {
    400: "Enter the six-digit code from the email.",
    401: "That code is invalid or has expired. Request a new one.",
    403: REFUSED,
    423: "This account is suspended.",
    429: "Too many wrong attempts from this connection. Wait a few minutes.",
  },
  password: {
    400: "Enter your username or email and your password.",
    401: "Wrong username, email or password.",
    403: REFUSED,
    423: "This account is suspended.",
    429: "Too many wrong passwords. Wait 15 minutes, or use Forgot password.",
  },
  setPassword: {
    400: "Use a password of 10 to 128 characters, not your username or email.",
    403: "Enter your current password, or sign in with a code again.",
    429: "Too many wrong passwords. Wait 15 minutes and try again.",
  },
  profile: {
    400: "Check the fields and try again.",
    403: REFUSED,
    409: "That username is already taken.",
    expired: "Your session has ended. Sign in again to save your profile.",
  },
  generic: GENERIC,
} as const;

type StatusMessages = Readonly<Record<number, string>>;

function messageFor(status: number, table: StatusMessages): string {
  return table[status] ?? GENERIC;
}

/** Runs one API call. A thrown error (network failure, bad response) becomes the unavailable message. */
async function attempt<T extends object>(run: () => Promise<FlowResult<T>>): Promise<FlowResult<T>> {
  try {
    return await run();
  } catch {
    return { ok: false, message: UNAVAILABLE };
  }
}

function requestHeaders(origin: string, cookieHeader: string | null, csrfToken?: string): Record<string, string> {
  const headers: Record<string, string> = { Origin: origin };
  if (cookieHeader !== null) {
    headers.cookie = cookieHeader;
  }
  if (csrfToken !== undefined) {
    headers["X-CSRF-Token"] = csrfToken;
  }
  return headers;
}

function setCookiesOf(response: Response): AppliedCookie[] {
  const cookies: AppliedCookie[] = [];
  for (const header of response.headers.getSetCookie()) {
    const parsed = parseSetCookie(header);
    if (parsed !== null) {
      cookies.push(parsed);
    }
  }
  return cookies;
}

/** Reads the current session. A missing cookie is "signed-out" without a request. */
export async function loadSession(client: ApiClient, cookieHeader: string | null): Promise<SessionState> {
  if (cookieHeader === null) {
    return { state: "signed-out" };
  }
  try {
    const { data, response } = await client.GET("/v1/auth/session", {
      headers: { cookie: cookieHeader },
    });
    if (response.status === 200 && data) {
      const { user, csrfToken, hasPassword, canSetPassword } = data;
      return { state: "signed-in", user, csrfToken, hasPassword, canSetPassword };
    }
    if (response.status === 401) {
      return { state: "expired" };
    }
    return { state: "unavailable" };
  } catch {
    return { state: "unavailable" };
  }
}

export async function sendCode(
  client: ApiClient,
  origin: string,
  email: string,
): Promise<FlowResult<{ challengeId: string }>> {
  return attempt(async (): Promise<FlowResult<{ challengeId: string }>> => {
    const { data, response } = await client.POST("/v1/auth/otp", {
      headers: requestHeaders(origin, null),
      body: { email },
    });
    if (response.status === 202 && data) {
      return { ok: true, challengeId: data.challengeId };
    }
    return { ok: false, message: messageFor(response.status, MESSAGES.send) };
  });
}

export async function verifyCode(
  client: ApiClient,
  input: { origin: string; cookieHeader: string | null; challengeId: string; code: string },
): Promise<FlowResult<{ user: User; cookies: AppliedCookie[] }>> {
  return attempt(async (): Promise<FlowResult<{ user: User; cookies: AppliedCookie[] }>> => {
    const { data, response } = await client.POST("/v1/auth/otp/verify", {
      headers: requestHeaders(input.origin, input.cookieHeader),
      body: { challengeId: input.challengeId, code: input.code },
    });
    if (response.status === 200 && data) {
      return { ok: true, user: data.user, cookies: setCookiesOf(response) };
    }
    return { ok: false, message: messageFor(response.status, MESSAGES.verify) };
  });
}

export async function signInWithPassword(
  client: ApiClient,
  input: { origin: string; cookieHeader: string | null; identifier: string; password: string },
): Promise<FlowResult<{ user: User; cookies: AppliedCookie[] }>> {
  return attempt(async (): Promise<FlowResult<{ user: User; cookies: AppliedCookie[] }>> => {
    const { data, response } = await client.POST("/v1/auth/password/sign-in", {
      headers: requestHeaders(input.origin, input.cookieHeader),
      body: { identifier: input.identifier, password: input.password },
    });
    if (response.status === 200 && data) {
      return { ok: true, user: data.user, cookies: setCookiesOf(response) };
    }
    return { ok: false, message: messageFor(response.status, MESSAGES.password) };
  });
}

/** reauth marks a refusal that signing in with a code again can get past. */
export type SetPasswordResult = { ok: true } | (FlowFailure & { reauth?: boolean });

export async function setPassword(
  client: ApiClient,
  input: { origin: string; cookieHeader: string | null; password: string; currentPassword?: string },
): Promise<SetPasswordResult> {
  try {
    const session = await loadSession(client, input.cookieHeader);
    if (session.state === "unavailable") {
      return { ok: false, message: UNAVAILABLE };
    }
    if (session.state !== "signed-in") {
      return { ok: false, message: MESSAGES.profile.expired, expired: true };
    }
    const { error, response } = await client.PUT("/v1/me/password", {
      headers: requestHeaders(input.origin, input.cookieHeader, session.csrfToken),
      body: { password: input.password, currentPassword: input.currentPassword },
    });
    if (response.status === 204) {
      return { ok: true };
    }
    if (response.status === 401) {
      return { ok: false, message: MESSAGES.profile.expired, expired: true };
    }
    if (response.status === 403) {
      // The one place API text is shown: the problem detail says which proof is missing.
      return { ok: false, message: error?.detail ?? MESSAGES.setPassword[403], reauth: true };
    }
    return { ok: false, message: messageFor(response.status, MESSAGES.setPassword) };
  } catch {
    return { ok: false, message: UNAVAILABLE };
  }
}

/** Revokes the session. With no session there is nothing to revoke, so the call succeeds. */
export async function signOut(
  client: ApiClient,
  input: { origin: string; cookieHeader: string | null },
): Promise<FlowResult<{ cookies: AppliedCookie[] }>> {
  return attempt(async (): Promise<FlowResult<{ cookies: AppliedCookie[] }>> => {
    const session = await loadSession(client, input.cookieHeader);
    if (session.state !== "signed-in") {
      return { ok: true, cookies: [] };
    }
    const { response } = await client.POST("/v1/auth/logout", {
      headers: requestHeaders(input.origin, input.cookieHeader, session.csrfToken),
    });
    if (response.status === 204) {
      return { ok: true, cookies: setCookiesOf(response) };
    }
    return { ok: false, message: messageFor(response.status, MESSAGES.profile) };
  });
}

/**
 * Permanently deletes the signed-in account. The server checks that
 * `confirmUsername` is the account's username before deleting anything.
 */
export async function deleteAccount(
  client: ApiClient,
  input: { origin: string; cookieHeader: string | null; confirmUsername: string },
): Promise<FlowResult<{ cookies: AppliedCookie[] }>> {
  return attempt(async (): Promise<FlowResult<{ cookies: AppliedCookie[] }>> => {
    const session = await loadSession(client, input.cookieHeader);
    if (session.state !== "signed-in") {
      return { ok: false, message: MESSAGES.profile.expired, expired: true };
    }
    const { response } = await client.DELETE("/v1/me", {
      headers: requestHeaders(input.origin, input.cookieHeader, session.csrfToken),
      body: { confirmUsername: input.confirmUsername },
    });
    if (response.status === 204) {
      return { ok: true, cookies: setCookiesOf(response) };
    }
    if (response.status === 400) {
      return { ok: false, message: "That doesn't match your username." };
    }
    if (response.status === 401) {
      return { ok: false, message: MESSAGES.profile.expired, expired: true };
    }
    return { ok: false, message: messageFor(response.status, MESSAGES.profile) };
  });
}

export async function saveProfile(
  client: ApiClient,
  input: { origin: string; cookieHeader: string | null; values: ProfileValues },
): Promise<FlowResult<{ user: User }>> {
  return attempt(async (): Promise<FlowResult<{ user: User }>> => {
    const session = await loadSession(client, input.cookieHeader);
    if (session.state !== "signed-in") {
      return { ok: false, message: MESSAGES.profile.expired, expired: true };
    }
    const { data, response } = await client.PATCH("/v1/me", {
      headers: requestHeaders(input.origin, input.cookieHeader, session.csrfToken),
      body: input.values,
    });
    if (response.status === 200 && data) {
      return { ok: true, user: data.user };
    }
    if (response.status === 401) {
      return { ok: false, message: MESSAGES.profile.expired, expired: true };
    }
    return { ok: false, message: messageFor(response.status, MESSAGES.profile) };
  });
}

/** Uploads a JPEG profile picture. */
export async function uploadAvatar(
  client: ApiClient,
  input: { origin: string; cookieHeader: string | null; image: ArrayBuffer },
): Promise<FlowResult> {
  return attempt(async (): Promise<FlowResult> => {
    const session = await loadSession(client, input.cookieHeader);
    if (session.state !== "signed-in") {
      return { ok: false, message: MESSAGES.profile.expired, expired: true };
    }
    const { response } = await client.PUT("/v1/me/avatar", {
      headers: {
        ...requestHeaders(input.origin, input.cookieHeader, session.csrfToken),
        "Content-Type": "image/jpeg",
      },
      // The schema types a binary body as a string; send the bytes untouched.
      body: "",
      bodySerializer: () => input.image,
    });
    if (response.status === 200) {
      return { ok: true };
    }
    if (response.status === 401) {
      return { ok: false, message: MESSAGES.profile.expired, expired: true };
    }
    if (response.status === 429) {
      return { ok: false, message: "Too many uploads. Wait a minute and try again." };
    }
    return { ok: false, message: messageFor(response.status, MESSAGES.profile) };
  });
}

export type Notification = components["schemas"]["Notification"];

export async function getNotifications(
  client: ApiClient,
  cookieHeader: string | null,
): Promise<FlowResult<{ notifications: Notification[] }>> {
  return attempt(async (): Promise<FlowResult<{ notifications: Notification[] }>> => {
    const { data, response } = await client.GET("/v1/notifications", {
      headers: cookieHeader ? { cookie: cookieHeader } : {},
    });
    if (response.status === 200 && data) {
      return { ok: true, notifications: data.notifications };
    }
    if (response.status === 401) {
      return { ok: false, message: MESSAGES.profile.expired, expired: true };
    }
    return { ok: false, message: GENERIC };
  });
}

export async function markNotificationsSeen(
  client: ApiClient,
  input: { origin: string; cookieHeader: string | null; through: string },
): Promise<FlowResult> {
  return attempt(async (): Promise<FlowResult> => {
    const session = await loadSession(client, input.cookieHeader);
    if (session.state !== "signed-in") {
      return { ok: false, message: MESSAGES.profile.expired, expired: true };
    }
    const { response } = await client.POST("/v1/notifications/seen", {
      body: { through: input.through },
      headers: requestHeaders(input.origin, input.cookieHeader, session.csrfToken),
    });
    return response.status === 204 ? { ok: true } : { ok: false, message: GENERIC };
  });
}

export type Note = components["schemas"]["Note"];

export async function getNotes(client: ApiClient, cookieHeader: string | null): Promise<FlowResult<{ notes: Note[] }>> {
  return attempt(async (): Promise<FlowResult<{ notes: Note[] }>> => {
    const { data, response } = await client.GET("/v1/notes", {
      headers: cookieHeader ? { cookie: cookieHeader } : {},
    });
    if (response.status === 200 && data) return { ok: true, notes: data.notes };
    if (response.status === 401) return { ok: false, message: MESSAGES.profile.expired, expired: true };
    return { ok: false, message: GENERIC };
  });
}

/** Sets my note, or deletes it when body is null. */
export async function setNote(
  client: ApiClient,
  input: { origin: string; cookieHeader: string | null; body: string | null },
): Promise<FlowResult> {
  return attempt(async (): Promise<FlowResult> => {
    const session = await loadSession(client, input.cookieHeader);
    if (session.state !== "signed-in") {
      return { ok: false, message: MESSAGES.profile.expired, expired: true };
    }
    const headers = requestHeaders(input.origin, input.cookieHeader, session.csrfToken);
    const { response } =
      input.body === null
        ? await client.DELETE("/v1/me/note", { headers })
        : await client.PUT("/v1/me/note", { headers, body: { body: input.body } });
    if (response.status === 204) return { ok: true };
    if (response.status === 400) return { ok: false, message: "A note is 1 to 60 characters on one line." };
    if (response.status === 429) return { ok: false, message: "Too many changes. Wait a moment." };
    return { ok: false, message: GENERIC };
  });
}

export type UserSummary = components["schemas"]["UserSummary"];
export type PublicProfile = components["schemas"]["PublicProfile"];

export async function searchUsers(
  client: ApiClient,
  input: { cookieHeader: string | null; query: string; limit?: number },
): Promise<FlowResult<{ users: UserSummary[] }>> {
  const trimmed = input.query.trim();
  if (!trimmed) {
    return { ok: true, users: [] };
  }
  return attempt(async (): Promise<FlowResult<{ users: UserSummary[] }>> => {
    const { data, response } = await client.GET("/v1/users", {
      headers: input.cookieHeader ? { cookie: input.cookieHeader } : {},
      params: {
        query: {
          q: trimmed,
          limit: input.limit ?? 10,
        },
      },
    });
    if (response.status === 200 && data) {
      return { ok: true, users: data.users };
    }
    if (response.status === 401) {
      return { ok: false, message: MESSAGES.profile.expired, expired: true };
    }
    if (response.status === 429) {
      return { ok: false, message: "Too many search requests. Wait a minute and try again." };
    }
    return { ok: false, message: GENERIC };
  });
}

export async function getPublicProfile(
  client: ApiClient,
  input: { cookieHeader: string | null; username: string },
): Promise<FlowResult<{ profile: UserSummary }>> {
  const trimmed = input.username.trim();
  if (!trimmed) {
    return { ok: false, message: "No profile has this username." };
  }
  return attempt(async (): Promise<FlowResult<{ profile: UserSummary }>> => {
    const { data, response } = await client.GET("/v1/users/{username}", {
      headers: input.cookieHeader ? { cookie: input.cookieHeader } : {},
      params: {
        path: { username: trimmed },
      },
    });
    if (response.status === 200 && data) {
      return { ok: true, profile: data };
    }
    if (response.status === 401) {
      return { ok: false, message: MESSAGES.profile.expired, expired: true };
    }
    if (response.status === 404) {
      return { ok: false, message: "No profile has this username." };
    }
    return { ok: false, message: GENERIC };
  });
}

export type FollowPerson =
  paths["/v1/me/people"]["get"]["responses"][200]["content"]["application/json"]["people"][number];

export async function listFollowPeople(
  client: ApiClient,
  cookieHeader: string | null,
): Promise<FlowResult<{ people: FollowPerson[] }>> {
  return attempt(async (): Promise<FlowResult<{ people: FollowPerson[] }>> => {
    const { data, response } = await client.GET("/v1/me/people", {
      headers: cookieHeader ? { cookie: cookieHeader } : {},
    });
    if (response.status === 200 && data) {
      return { ok: true, people: data.people };
    }
    if (response.status === 401) {
      return { ok: false, message: MESSAGES.profile.expired, expired: true };
    }
    return { ok: false, message: GENERIC };
  });
}

export async function removeFollower(
  client: ApiClient,
  input: { origin: string; cookieHeader: string | null; username: string },
): Promise<FlowResult> {
  return attempt(async (): Promise<FlowResult> => {
    const session = await loadSession(client, input.cookieHeader);
    if (session.state !== "signed-in") {
      return { ok: false, message: MESSAGES.profile.expired, expired: true };
    }
    const { response } = await client.DELETE("/v1/me/followers/{username}", {
      headers: requestHeaders(input.origin, input.cookieHeader, session.csrfToken),
      params: { path: { username: input.username } },
    });
    if (response.status === 204) {
      return { ok: true };
    }
    if (response.status === 401) {
      return { ok: false, message: MESSAGES.profile.expired, expired: true };
    }
    if (response.status === 403) {
      return { ok: false, message: REFUSED };
    }
    if (response.status === 404) {
      return { ok: false, message: "No profile has this username." };
    }
    return { ok: false, message: GENERIC };
  });
}

export async function followUser(
  client: ApiClient,
  input: { origin: string; cookieHeader: string | null; username: string },
): Promise<FlowResult> {
  const trimmed = input.username.trim();
  return attempt(async (): Promise<FlowResult> => {
    const session = await loadSession(client, input.cookieHeader);
    if (session.state !== "signed-in") {
      return { ok: false, message: MESSAGES.profile.expired, expired: true };
    }
    const { response } = await client.POST("/v1/users/{username}/follow", {
      headers: requestHeaders(input.origin, input.cookieHeader, session.csrfToken),
      params: { path: { username: trimmed } },
    });
    if (response.status === 204) {
      return { ok: true };
    }
    if (response.status === 400) {
      return { ok: false, message: "You can’t add yourself." };
    }
    if (response.status === 401) {
      return { ok: false, message: MESSAGES.profile.expired, expired: true };
    }
    if (response.status === 403) {
      return { ok: false, message: REFUSED };
    }
    if (response.status === 404) {
      return { ok: false, message: "No profile has this username." };
    }
    if (response.status === 429) {
      return { ok: false, message: "Too many changes at once. Wait a minute and try again." };
    }
    return { ok: false, message: GENERIC };
  });
}

export async function unfollowUser(
  client: ApiClient,
  input: { origin: string; cookieHeader: string | null; username: string },
): Promise<FlowResult> {
  const trimmed = input.username.trim();
  return attempt(async (): Promise<FlowResult> => {
    const session = await loadSession(client, input.cookieHeader);
    if (session.state !== "signed-in") {
      return { ok: false, message: MESSAGES.profile.expired, expired: true };
    }
    const { response } = await client.DELETE("/v1/users/{username}/follow", {
      headers: requestHeaders(input.origin, input.cookieHeader, session.csrfToken),
      params: { path: { username: trimmed } },
    });
    if (response.status === 204) {
      return { ok: true };
    }
    if (response.status === 401) {
      return { ok: false, message: MESSAGES.profile.expired, expired: true };
    }
    if (response.status === 403) {
      return { ok: false, message: REFUSED };
    }
    if (response.status === 404) {
      return { ok: false, message: "No profile has this username." };
    }
    if (response.status === 429) {
      return { ok: false, message: "Too many changes at once. Wait a minute and try again." };
    }
    return { ok: false, message: GENERIC };
  });
}
