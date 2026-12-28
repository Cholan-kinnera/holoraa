import type { ChatTheme, ChatWallpaper } from "./look";
import type { ApiClient } from "@/lib/api/client";
import type { components } from "@/lib/api/schema";
import { parseRetryAfterHeader } from "./retry-after";

/**
 * Messaging domain flows against the Go API.
 * Each function accepts an ApiClient instance so unit tests can provide fakes.
 * Server-side session tokens and CSRF headers are forwarded securely.
 */

/** A direct chat, or a group: then `peer` only carries what to show, and `group` the rest. */
export type Conversation = components["schemas"]["Conversation"] & { group?: components["schemas"]["Group"] };
export type Message = components["schemas"]["Message"];
export type ChatNotice = components["schemas"]["ChatNotice"];
export type MessageSnippet = components["schemas"]["MessageSnippet"];
export type UserSettings = components["schemas"]["UserSettings"];
export type Device = components["schemas"]["Device"];
export type RealtimeTicket = components["schemas"]["RealtimeTicketResponse"];
export type Problem = components["schemas"]["Problem"];

export type FlowFailure = {
  ok: false;
  message: string;
  expired?: boolean;
  invalidCursor?: boolean;
  /** Safe wait in seconds taken from a Retry-After header (see retry-after.ts). */
  retryAfterSeconds?: number;
};
export type FlowResult<T = void> =
  | (T extends void ? { ok: true } : { ok: true } & T)
  | FlowFailure;

export const MESSAGES = {
  unavailable: "Holoraa cannot be reached right now. Try again shortly.",
  sessionExpired: "Your session has ended. Sign in again to continue.",
  refused: "This request was refused. Reload the page and try again.",
  generic: "Something went wrong. Try again.",
  rateLimited: "Too many requests. Please wait a moment and try again.",
} as const;

/** Runs one API call. Network and unexpected transport errors map to unavailable. */
export async function attempt<T extends object>(run: () => Promise<FlowResult<T>>): Promise<FlowResult<T>> {
  try {
    return await run();
  } catch {
    return { ok: false, message: MESSAGES.unavailable };
  }
}

/** Formats request headers including cookie, origin, and CSRF token when present. */
export function requestHeaders(
  cookieHeader: string | null,
  origin?: string,
  csrfToken?: string,
): Record<string, string> {
  const headers: Record<string, string> = {};
  if (cookieHeader !== null && cookieHeader !== "") {
    headers.cookie = cookieHeader;
  }
  if (origin !== undefined && origin !== "") {
    headers.Origin = origin;
  }
  if (csrfToken !== undefined && csrfToken !== "") {
    headers["X-CSRF-Token"] = csrfToken;
  }
  return headers;
}

/** Extracts a safe error detail string from an RFC 9457 Problem Details body. */
function extractErrorDetail(error: unknown, fallback: string): string {
  if (error && typeof error === "object" && "detail" in error) {
    const detail = (error as { detail?: unknown }).detail;
    if (typeof detail === "string" && detail.trim().length > 0) {
      return detail.trim();
    }
  }
  return fallback;
}

// ---------------------------------------------------------------------------
// 1. listConversations
// ---------------------------------------------------------------------------
export async function listConversations(
  client: ApiClient,
  input: { cookieHeader: string | null },
): Promise<FlowResult<{ conversations: Conversation[] }>> {
  return attempt(async (): Promise<FlowResult<{ conversations: Conversation[] }>> => {
    const { data, error, response } = await client.GET("/v1/conversations", {
      headers: requestHeaders(input.cookieHeader),
    });

    if (response.status === 200 && data) {
      return { ok: true, conversations: data.conversations };
    }
    if (response.status === 401) {
      return { ok: false, message: MESSAGES.sessionExpired, expired: true };
    }
    return { ok: false, message: extractErrorDetail(error, MESSAGES.generic) };
  });
}

// ---------------------------------------------------------------------------
// 2. getOrCreateDirectConversation
// ---------------------------------------------------------------------------
export async function getOrCreateDirectConversation(
  client: ApiClient,
  input: {
    origin: string;
    cookieHeader: string | null;
    csrfToken: string;
    targetUsername: string;
  },
): Promise<FlowResult<{ conversation: Conversation; created: boolean }>> {
  const targetUsername = input.targetUsername.trim();
  return attempt(async (): Promise<FlowResult<{ conversation: Conversation; created: boolean }>> => {
    const { data, error, response } = await client.POST("/v1/conversations/direct", {
      headers: requestHeaders(input.cookieHeader, input.origin, input.csrfToken),
      body: { targetUsername },
    });

    if ((response.status === 200 || response.status === 201) && data) {
      return { ok: true, conversation: data, created: response.status === 201 };
    }
    if (response.status === 401) {
      return { ok: false, message: MESSAGES.sessionExpired, expired: true };
    }
    if (response.status === 403) {
      // Fixed text on purpose: whether it is a block or a declined request is never revealed.
      return { ok: false, message: "You can't message this person right now." };
    }
    if (response.status === 404) {
      return { ok: false, message: extractErrorDetail(error, "User not found.") };
    }
    return { ok: false, message: extractErrorDetail(error, MESSAGES.generic) };
  });
}

// ---------------------------------------------------------------------------
// 3. getConversation
// ---------------------------------------------------------------------------
export async function getConversation(
  client: ApiClient,
  input: {
    cookieHeader: string | null;
    conversationId: string;
  },
): Promise<FlowResult<{ conversation: Conversation }>> {
  const conversationId = input.conversationId.trim();
  return attempt(async (): Promise<FlowResult<{ conversation: Conversation }>> => {
    const { data, error, response } = await client.GET("/v1/conversations/{id}", {
      headers: requestHeaders(input.cookieHeader),
      params: { path: { id: conversationId } },
    });

    if (response.status === 200 && data) {
      return { ok: true, conversation: data };
    }
    if (response.status === 401) {
      return { ok: false, message: MESSAGES.sessionExpired, expired: true };
    }
    if (response.status === 403) {
      return { ok: false, message: extractErrorDetail(error, "You do not have access to this conversation.") };
    }
    if (response.status === 404) {
      return { ok: false, message: extractErrorDetail(error, "Conversation not found.") };
    }
    return { ok: false, message: extractErrorDetail(error, MESSAGES.generic) };
  });
}

// ---------------------------------------------------------------------------
// 4. acceptMessageRequest
// ---------------------------------------------------------------------------
export async function acceptMessageRequest(
  client: ApiClient,
  input: {
    origin: string;
    cookieHeader: string | null;
    csrfToken: string;
    conversationId: string;
  },
): Promise<FlowResult<{ conversation: Conversation }>> {
  const conversationId = input.conversationId.trim();
  return attempt(async (): Promise<FlowResult<{ conversation: Conversation }>> => {
    const { data, error, response } = await client.POST("/v1/conversations/{id}/accept", {
      headers: requestHeaders(input.cookieHeader, input.origin, input.csrfToken),
      params: { path: { id: conversationId } },
    });

    if (response.status === 200 && data) {
      return { ok: true, conversation: data };
    }
    if (response.status === 401) {
      return { ok: false, message: MESSAGES.sessionExpired, expired: true };
    }
    if (response.status === 403) {
      // Fixed text: the reason (for example a block) is never shown.
      return { ok: false, message: "This request can't be accepted." };
    }
    if (response.status === 404) {
      return { ok: false, message: extractErrorDetail(error, "Conversation not found.") };
    }
    return { ok: false, message: extractErrorDetail(error, MESSAGES.generic) };
  });
}

// ---------------------------------------------------------------------------
// 5. declineMessageRequest
// ---------------------------------------------------------------------------
export async function declineMessageRequest(
  client: ApiClient,
  input: {
    origin: string;
    cookieHeader: string | null;
    csrfToken: string;
    conversationId: string;
  },
): Promise<FlowResult<{ conversation: Conversation }>> {
  const conversationId = input.conversationId.trim();
  return attempt(async (): Promise<FlowResult<{ conversation: Conversation }>> => {
    const { data, error, response } = await client.POST("/v1/conversations/{id}/decline", {
      headers: requestHeaders(input.cookieHeader, input.origin, input.csrfToken),
      params: { path: { id: conversationId } },
    });

    if (response.status === 200 && data) {
      return { ok: true, conversation: data };
    }
    if (response.status === 401) {
      return { ok: false, message: MESSAGES.sessionExpired, expired: true };
    }
    if (response.status === 403) {
      return { ok: false, message: extractErrorDetail(error, MESSAGES.refused) };
    }
    if (response.status === 404) {
      return { ok: false, message: extractErrorDetail(error, "Conversation not found.") };
    }
    return { ok: false, message: extractErrorDetail(error, MESSAGES.generic) };
  });
}

// ---------------------------------------------------------------------------
// 6. getMessages
// ---------------------------------------------------------------------------
export async function getMessages(
  client: ApiClient,
  input: {
    cookieHeader: string | null;
    conversationId: string;
    before?: string;
    after?: string;
    limit?: number;
  },
): Promise<FlowResult<{ messages: Message[]; hasMore: boolean }>> {
  const conversationId = input.conversationId.trim();
  return attempt(async (): Promise<FlowResult<{ messages: Message[]; hasMore: boolean }>> => {
    const query: { before?: string; after?: string; limit?: number } = {};
    if (input.before) query.before = input.before.trim();
    if (input.after) query.after = input.after.trim();
    if (input.limit !== undefined) query.limit = input.limit;

    const { data, error, response } = await client.GET("/v1/conversations/{id}/messages", {
      headers: requestHeaders(input.cookieHeader),
      params: {
        path: { id: conversationId },
        query,
      },
    });

    if (response.status === 200 && data) {
      return { ok: true, messages: data.messages, hasMore: data.hasMore };
    }
    if (response.status === 400) {
      return {
        ok: false,
        message: extractErrorDetail(error, "Invalid pagination cursor."),
        invalidCursor: true,
      };
    }
    if (response.status === 401) {
      return { ok: false, message: MESSAGES.sessionExpired, expired: true };
    }
    if (response.status === 403) {
      return { ok: false, message: extractErrorDetail(error, "You do not have access to these messages.") };
    }
    if (response.status === 404) {
      return { ok: false, message: extractErrorDetail(error, "Conversation not found.") };
    }
    return { ok: false, message: extractErrorDetail(error, MESSAGES.generic) };
  });
}

// ---------------------------------------------------------------------------
// 7. sendMessage
// ---------------------------------------------------------------------------
export async function sendMessage(
  client: ApiClient,
  input: {
    origin: string;
    cookieHeader: string | null;
    csrfToken: string;
    conversationId: string;
    clientMessageId: string;
    content: string;
    /** The sender's screen showed temp chat on. */
    temporary?: boolean;
    /** A file uploaded with createFile. */
    fileId?: string;
  },
): Promise<FlowResult<{ message: Message }>> {
  const conversationId = input.conversationId.trim();
  const clientMessageId = input.clientMessageId.trim();
  const content = input.content.trim();

  return attempt(async (): Promise<FlowResult<{ message: Message }>> => {
    const { data, error, response } = await client.POST("/v1/conversations/{id}/messages", {
      headers: requestHeaders(input.cookieHeader, input.origin, input.csrfToken),
      params: { path: { id: conversationId } },
      body: { clientMessageId, content, ...(input.temporary ? { temporary: true } : {}), ...(input.fileId ? { fileId: input.fileId } : {}) },
    });

    if (response.status === 201 && data) {
      return { ok: true, message: data };
    }
    if (response.status === 401) {
      return { ok: false, message: MESSAGES.sessionExpired, expired: true };
    }
    if (response.status === 403) {
      // Fixed text on purpose: a blocked sender must not learn they were blocked.
      return { ok: false, message: "Not delivered." };
    }
    if (response.status === 404) {
      return { ok: false, message: extractErrorDetail(error, "Conversation not found.") };
    }
    if (response.status === 429) {
      return { ok: false, message: MESSAGES.rateLimited };
    }
    return { ok: false, message: extractErrorDetail(error, MESSAGES.generic) };
  });
}

// ---------------------------------------------------------------------------
// 8. markConversationRead
// ---------------------------------------------------------------------------
export async function markConversationRead(
  client: ApiClient,
  input: {
    origin: string;
    cookieHeader: string | null;
    csrfToken: string;
    conversationId: string;
    messageId: string;
  },
): Promise<FlowResult> {
  const conversationId = input.conversationId.trim();
  const messageId = input.messageId.trim();

  return attempt(async (): Promise<FlowResult> => {
    const { error, response } = await client.POST("/v1/conversations/{id}/read", {
      headers: requestHeaders(input.cookieHeader, input.origin, input.csrfToken),
      params: { path: { id: conversationId } },
      body: { messageId },
    });

    if (response.status === 204) {
      return { ok: true };
    }
    if (response.status === 401) {
      return { ok: false, message: MESSAGES.sessionExpired, expired: true };
    }
    if (response.status === 403) {
      return { ok: false, message: extractErrorDetail(error, MESSAGES.refused) };
    }
    if (response.status === 404) {
      return { ok: false, message: extractErrorDetail(error, "Conversation or message not found.") };
    }
    return { ok: false, message: extractErrorDetail(error, MESSAGES.generic) };
  });
}

// ---------------------------------------------------------------------------
// 9. markMessageDelivered
// ---------------------------------------------------------------------------
export async function markMessageDelivered(
  client: ApiClient,
  input: {
    origin: string;
    cookieHeader: string | null;
    csrfToken: string;
    conversationId: string;
    messageId: string;
  },
): Promise<FlowResult> {
  const conversationId = input.conversationId.trim();
  const messageId = input.messageId.trim();

  return attempt(async (): Promise<FlowResult> => {
    const { error, response } = await client.POST("/v1/conversations/{id}/messages/{messageId}/delivered", {
      headers: requestHeaders(input.cookieHeader, input.origin, input.csrfToken),
      params: { path: { id: conversationId, messageId } },
    });

    if (response.status === 204) {
      return { ok: true };
    }
    if (response.status === 401) {
      return { ok: false, message: MESSAGES.sessionExpired, expired: true };
    }
    if (response.status === 403) {
      return { ok: false, message: extractErrorDetail(error, MESSAGES.refused) };
    }
    if (response.status === 404) {
      return { ok: false, message: extractErrorDetail(error, "Message not found.") };
    }
    return { ok: false, message: extractErrorDetail(error, MESSAGES.generic) };
  });
}

// 9a. deleteMessage
// ---------------------------------------------------------------------------
/** Deletes one of the caller's own messages for everyone. */
export async function deleteMessage(
  client: ApiClient,
  input: {
    origin: string;
    cookieHeader: string | null;
    csrfToken: string;
    conversationId: string;
    messageId: string;
  },
): Promise<FlowResult> {
  return attempt(async (): Promise<FlowResult> => {
    const { response } = await client.DELETE("/v1/conversations/{id}/messages/{messageId}", {
      headers: requestHeaders(input.cookieHeader, input.origin, input.csrfToken),
      params: { path: { id: input.conversationId.trim(), messageId: input.messageId.trim() } },
    });
    if (response.status === 204) {
      return { ok: true };
    }
    if (response.status === 401) {
      return { ok: false, message: MESSAGES.sessionExpired, expired: true };
    }
    return { ok: false, message: "Couldn't delete this message." };
  });
}

// Our Holorie: messages both people keep
// ---------------------------------------------------------------------------
export async function setKept(
  client: ApiClient,
  input: {
    origin: string;
    cookieHeader: string | null;
    csrfToken: string;
    conversationId: string;
    messageId: string;
    kept: boolean;
  },
): Promise<FlowResult> {
  return attempt(async (): Promise<FlowResult> => {
    const path = "/v1/conversations/{id}/messages/{messageId}/keep";
    const options = {
      headers: requestHeaders(input.cookieHeader, input.origin, input.csrfToken),
      params: { path: { id: input.conversationId, messageId: input.messageId } },
    };
    const { response } = input.kept ? await client.PUT(path, options) : await client.DELETE(path, options);
    if (response.status === 204) return { ok: true };
    if (response.status === 401) return { ok: false, message: MESSAGES.sessionExpired, expired: true };
    return { ok: false, message: input.kept ? "This message can’t be kept." : "Couldn’t remove this message." };
  });
}

export async function getKept(
  client: ApiClient,
  input: { cookieHeader: string | null; conversationId: string },
): Promise<FlowResult<{ messages: Message[] }>> {
  return attempt(async (): Promise<FlowResult<{ messages: Message[] }>> => {
    const { data, response } = await client.GET("/v1/conversations/{id}/kept", {
      headers: requestHeaders(input.cookieHeader),
      params: { path: { id: input.conversationId } },
    });
    if (response.status === 200 && data) return { ok: true, messages: data.messages };
    if (response.status === 401) return { ok: false, message: MESSAGES.sessionExpired, expired: true };
    return { ok: false, message: "Couldn’t load Our Holorie." };
  });
}

export async function getChatNotices(
  client: ApiClient,
  input: { cookieHeader: string | null; conversationId: string },
): Promise<FlowResult<{ notices: ChatNotice[] }>> {
  return attempt(async (): Promise<FlowResult<{ notices: ChatNotice[] }>> => {
    const { data, response } = await client.GET("/v1/conversations/{id}/notices", {
      headers: requestHeaders(input.cookieHeader),
      params: { path: { id: input.conversationId } },
    });
    if (response.status === 200 && data) return { ok: true, notices: data.notices };
    if (response.status === 401) return { ok: false, message: MESSAGES.sessionExpired, expired: true };
    return { ok: false, message: MESSAGES.generic };
  });
}

// 9c. Device keys (ADR 0011)
// ---------------------------------------------------------------------------
export async function publishDevice(
  client: ApiClient,
  input: {
    origin: string;
    cookieHeader: string | null;
    csrfToken: string;
    keys: { identityKey: string; encKey: string; encKeyId: number; encKeySig: string };
  },
): Promise<FlowResult<{ device: Device }>> {
  return attempt(async (): Promise<FlowResult<{ device: Device }>> => {
    const { data, response } = await client.PUT("/v1/devices", {
      headers: requestHeaders(input.cookieHeader, input.origin, input.csrfToken),
      body: input.keys,
    });
    if (response.status === 200 && data) {
      return { ok: true, device: data.device };
    }
    if (response.status === 401) {
      return { ok: false, message: MESSAGES.sessionExpired, expired: true };
    }
    return { ok: false, message: "Couldn't set up encryption on this device." };
  });
}

export async function getConversationDevices(
  client: ApiClient,
  input: { cookieHeader: string | null; conversationId: string },
): Promise<FlowResult<{ devices: Device[] }>> {
  return attempt(async (): Promise<FlowResult<{ devices: Device[] }>> => {
    const { data, response } = await client.GET("/v1/conversations/{id}/devices", {
      headers: requestHeaders(input.cookieHeader),
      params: { path: { id: input.conversationId } },
    });
    if (response.status === 200 && data) {
      return { ok: true, devices: data.devices };
    }
    if (response.status === 401) {
      return { ok: false, message: MESSAGES.sessionExpired, expired: true };
    }
    return { ok: false, message: "Couldn't load encryption keys for this chat." };
  });
}

export async function deleteDevice(
  client: ApiClient,
  input: { origin: string; cookieHeader: string | null; csrfToken: string; deviceId: string },
): Promise<FlowResult> {
  return attempt(async (): Promise<FlowResult> => {
    const { response } = await client.DELETE("/v1/devices/{deviceId}", {
      headers: requestHeaders(input.cookieHeader, input.origin, input.csrfToken),
      params: { path: { deviceId: input.deviceId } },
    });
    if (response.status === 204 || response.status === 404) {
      return { ok: true };
    }
    return { ok: false, message: MESSAGES.generic };
  });
}

// 9b. markConversationDelivered
// ---------------------------------------------------------------------------
export async function markConversationDelivered(
  client: ApiClient,
  input: {
    origin: string;
    cookieHeader: string | null;
    csrfToken: string;
    conversationId: string;
    sequenceNum: number;
  },
): Promise<FlowResult> {
  const conversationId = input.conversationId.trim();

  return attempt(async (): Promise<FlowResult> => {
    const { error, response } = await client.POST("/v1/conversations/{id}/delivered", {
      headers: requestHeaders(input.cookieHeader, input.origin, input.csrfToken),
      params: { path: { id: conversationId } },
      body: { sequenceNum: input.sequenceNum },
    });

    if (response.status === 204) {
      return { ok: true };
    }
    if (response.status === 401) {
      return { ok: false, message: MESSAGES.sessionExpired, expired: true };
    }
    if (response.status === 403) {
      return { ok: false, message: extractErrorDetail(error, MESSAGES.refused) };
    }
    if (response.status === 404) {
      return { ok: false, message: extractErrorDetail(error, "Conversation not found.") };
    }
    return { ok: false, message: extractErrorDetail(error, MESSAGES.generic) };
  });
}

// ---------------------------------------------------------------------------
// 10. blockUser
// ---------------------------------------------------------------------------
export async function blockUser(
  client: ApiClient,
  input: {
    origin: string;
    cookieHeader: string | null;
    csrfToken: string;
    username: string;
  },
): Promise<FlowResult> {
  const username = input.username.trim();

  return attempt(async (): Promise<FlowResult> => {
    const { error, response } = await client.POST("/v1/users/{username}/block", {
      headers: requestHeaders(input.cookieHeader, input.origin, input.csrfToken),
      params: { path: { username } },
    });

    if (response.status === 204) {
      return { ok: true };
    }
    if (response.status === 400) {
      return { ok: false, message: extractErrorDetail(error, "You cannot block yourself.") };
    }
    if (response.status === 401) {
      return { ok: false, message: MESSAGES.sessionExpired, expired: true };
    }
    if (response.status === 404) {
      return { ok: false, message: extractErrorDetail(error, "User not found.") };
    }
    return { ok: false, message: extractErrorDetail(error, MESSAGES.generic) };
  });
}

export async function getBlockedUsers(
  client: ApiClient,
  input: { cookieHeader: string | null },
): Promise<FlowResult<{ users: components["schemas"]["UserSummary"][] }>> {
  return attempt(async (): Promise<FlowResult<{ users: components["schemas"]["UserSummary"][] }>> => {
    const { data, response } = await client.GET("/v1/me/blocks", {
      headers: input.cookieHeader ? { cookie: input.cookieHeader } : {},
    });
    if (response.status === 200 && data) {
      return { ok: true, users: data.users };
    }
    if (response.status === 401) {
      return { ok: false, message: MESSAGES.sessionExpired, expired: true };
    }
    return { ok: false, message: MESSAGES.generic };
  });
}

// ---------------------------------------------------------------------------
// 11. unblockUser
// ---------------------------------------------------------------------------
export async function unblockUser(
  client: ApiClient,
  input: {
    origin: string;
    cookieHeader: string | null;
    csrfToken: string;
    username: string;
  },
): Promise<FlowResult> {
  const username = input.username.trim();

  return attempt(async (): Promise<FlowResult> => {
    const { error, response } = await client.DELETE("/v1/users/{username}/block", {
      headers: requestHeaders(input.cookieHeader, input.origin, input.csrfToken),
      params: { path: { username } },
    });

    if (response.status === 204) {
      return { ok: true };
    }
    if (response.status === 401) {
      return { ok: false, message: MESSAGES.sessionExpired, expired: true };
    }
    if (response.status === 404) {
      return { ok: false, message: extractErrorDetail(error, "User not found.") };
    }
    return { ok: false, message: extractErrorDetail(error, MESSAGES.generic) };
  });
}

// ---------------------------------------------------------------------------
// 12. issueRealtimeTicket
// ---------------------------------------------------------------------------
export async function issueRealtimeTicket(
  client: ApiClient,
  input: {
    origin: string;
    cookieHeader: string | null;
    csrfToken: string;
  },
): Promise<FlowResult<{ ticket: string; expiresIn: number }>> {
  return attempt(async (): Promise<FlowResult<{ ticket: string; expiresIn: number }>> => {
    const { data, error, response } = await client.POST("/v1/realtime/ticket", {
      headers: requestHeaders(input.cookieHeader, input.origin, input.csrfToken),
    });

    if (response.status === 201 && data) {
      return { ok: true, ticket: data.ticket, expiresIn: data.expiresIn };
    }
    if (response.status === 401) {
      return { ok: false, message: MESSAGES.sessionExpired, expired: true };
    }
    if (response.status === 429) {
      const retryAfterSeconds = parseRetryAfterHeader(response.headers.get("Retry-After"));
      return {
        ok: false,
        message: "Too many ticket requests. Please wait a moment.",
        ...(retryAfterSeconds !== undefined ? { retryAfterSeconds } : {}),
      };
    }
    return { ok: false, message: extractErrorDetail(error, MESSAGES.generic) };
  });
}

// ---------------------------------------------------------------------------
// 13. getMySettings
// ---------------------------------------------------------------------------
export async function getMySettings(
  client: ApiClient,
  input: {
    cookieHeader: string | null;
  },
): Promise<FlowResult<{ settings: UserSettings }>> {
  return attempt(async (): Promise<FlowResult<{ settings: UserSettings }>> => {
    const { data, error, response } = await client.GET("/v1/me/settings", {
      headers: requestHeaders(input.cookieHeader),
    });

    if (response.status === 200 && data) {
      return { ok: true, settings: data };
    }
    if (response.status === 401) {
      return { ok: false, message: MESSAGES.sessionExpired, expired: true };
    }
    return { ok: false, message: extractErrorDetail(error, MESSAGES.generic) };
  });
}

// ---------------------------------------------------------------------------
// 14. updateMySettings
// ---------------------------------------------------------------------------
export async function updateMySettings(
  client: ApiClient,
  input: {
    origin: string;
    cookieHeader: string | null;
    csrfToken: string;
    readReceiptsEnabled?: boolean;
    showLastSeen?: boolean;
  },
): Promise<FlowResult<{ settings: UserSettings }>> {
  return attempt(async (): Promise<FlowResult<{ settings: UserSettings }>> => {
    const { data, error, response } = await client.PATCH("/v1/me/settings", {
      headers: requestHeaders(input.cookieHeader, input.origin, input.csrfToken),
      body: { readReceiptsEnabled: input.readReceiptsEnabled, showLastSeen: input.showLastSeen },
    });

    if (response.status === 200 && data) {
      return { ok: true, settings: data };
    }
    if (response.status === 401) {
      return { ok: false, message: MESSAGES.sessionExpired, expired: true };
    }
    if (response.status === 403) {
      return { ok: false, message: extractErrorDetail(error, MESSAGES.refused) };
    }
    return { ok: false, message: extractErrorDetail(error, MESSAGES.generic) };
  });
}

// ---------------------------------------------------------------------------
// 15. reactions (encrypted; see useChatFeel)
// ---------------------------------------------------------------------------
export type ServerReaction = components["schemas"]["Reaction"];

export async function getReactions(
  client: ApiClient,
  input: { cookieHeader: string | null; conversationId: string },
): Promise<FlowResult<{ reactions: ServerReaction[] }>> {
  return attempt(async (): Promise<FlowResult<{ reactions: ServerReaction[] }>> => {
    const { data, error, response } = await client.GET("/v1/conversations/{id}/reactions", {
      params: { path: { id: input.conversationId } },
      headers: requestHeaders(input.cookieHeader),
    });
    if (response.status === 200 && data) return { ok: true, reactions: data.reactions };
    if (response.status === 401) return { ok: false, message: MESSAGES.sessionExpired, expired: true };
    return { ok: false, message: extractErrorDetail(error, MESSAGES.generic) };
  });
}

export async function setTempChat(
  client: ApiClient,
  input: {
    origin: string;
    cookieHeader: string | null;
    csrfToken: string;
    conversationId: string;
    enabled: boolean;
  },
): Promise<FlowResult> {
  return attempt(async (): Promise<FlowResult> => {
    const { error, response } = await client.PUT("/v1/conversations/{id}/temp", {
      params: { path: { id: input.conversationId } },
      headers: requestHeaders(input.cookieHeader, input.origin, input.csrfToken),
      body: { enabled: input.enabled },
    });
    if (response.status === 204) return { ok: true };
    if (response.status === 401) return { ok: false, message: MESSAGES.sessionExpired, expired: true };
    return { ok: false, message: extractErrorDetail(error, MESSAGES.generic) };
  });
}

export async function setChatLook(
  client: ApiClient,
  input: {
    origin: string;
    cookieHeader: string | null;
    csrfToken: string;
    conversationId: string;
    theme: ChatTheme;
    wallpaper: ChatWallpaper;
  },
): Promise<FlowResult> {
  return attempt(async (): Promise<FlowResult> => {
    const { error, response } = await client.PUT("/v1/conversations/{id}/look", {
      params: { path: { id: input.conversationId } },
      headers: requestHeaders(input.cookieHeader, input.origin, input.csrfToken),
      body: { theme: input.theme, wallpaper: input.wallpaper },
    });
    if (response.status === 204) return { ok: true };
    if (response.status === 401) return { ok: false, message: MESSAGES.sessionExpired, expired: true };
    return { ok: false, message: extractErrorDetail(error, MESSAGES.generic) };
  });
}

export async function setNickname(
  client: ApiClient,
  input: { origin: string; cookieHeader: string | null; csrfToken: string; conversationId: string; nickname: string },
): Promise<FlowResult> {
  return attempt(async (): Promise<FlowResult> => {
    const { error, response } = await client.PUT("/v1/conversations/{id}/nickname", {
      params: { path: { id: input.conversationId } },
      headers: requestHeaders(input.cookieHeader, input.origin, input.csrfToken),
      body: { nickname: input.nickname },
    });
    if (response.status === 204) return { ok: true };
    if (response.status === 401) return { ok: false, message: MESSAGES.sessionExpired, expired: true };
    return { ok: false, message: extractErrorDetail(error, MESSAGES.generic) };
  });
}

export async function setConversationPreferences(
  client: ApiClient,
  input: {
    origin: string;
    cookieHeader: string | null;
    csrfToken: string;
    conversationId: string;
    pinned?: boolean;
    muted?: boolean;
  },
): Promise<FlowResult> {
  return attempt(async (): Promise<FlowResult> => {
    const { error, response } = await client.PUT("/v1/conversations/{id}/preferences", {
      params: { path: { id: input.conversationId } },
      headers: requestHeaders(input.cookieHeader, input.origin, input.csrfToken),
      body: { pinned: input.pinned, muted: input.muted }, // absent fields are left alone
    });
    if (response.status === 204) return { ok: true };
    if (response.status === 401) return { ok: false, message: MESSAGES.sessionExpired, expired: true };
    return { ok: false, message: extractErrorDetail(error, MESSAGES.generic) };
  });
}

export async function setReaction(
  client: ApiClient,
  input: {
    origin: string;
    cookieHeader: string | null;
    csrfToken: string;
    conversationId: string;
    messageId: string;
    /** Null removes the reaction. */
    reaction: { clientReactionId: string; content: string } | null;
  },
): Promise<FlowResult> {
  return attempt(async (): Promise<FlowResult> => {
    const path = "/v1/conversations/{id}/messages/{messageId}/reaction";
    const params = { path: { id: input.conversationId, messageId: input.messageId } };
    const headers = requestHeaders(input.cookieHeader, input.origin, input.csrfToken);
    const { error, response } = input.reaction
      ? await client.PUT(path, { params, headers, body: input.reaction })
      : await client.DELETE(path, { params, headers });
    if (response.status === 204) return { ok: true };
    if (response.status === 401) return { ok: false, message: MESSAGES.sessionExpired, expired: true };
    return { ok: false, message: extractErrorDetail(error, MESSAGES.generic) };
  });
}

// ---------------------------------------------------------------------------
// 16. Web Push
// ---------------------------------------------------------------------------
export async function getPushKey(
  client: ApiClient,
  input: { cookieHeader: string | null },
): Promise<FlowResult<{ publicKey: string }>> {
  return attempt(async (): Promise<FlowResult<{ publicKey: string }>> => {
    const { data, error, response } = await client.GET("/v1/push/key", {
      headers: requestHeaders(input.cookieHeader),
    });
    if (response.status === 200 && data) return { ok: true, publicKey: data.publicKey };
    if (response.status === 401) return { ok: false, message: MESSAGES.sessionExpired, expired: true };
    return { ok: false, message: extractErrorDetail(error, MESSAGES.generic) };
  });
}

export async function setPushSubscription(
  client: ApiClient,
  input: { origin: string; cookieHeader: string | null; csrfToken: string; endpoint: string; enabled: boolean },
): Promise<FlowResult> {
  return attempt(async (): Promise<FlowResult> => {
    const options = {
      headers: requestHeaders(input.cookieHeader, input.origin, input.csrfToken),
      body: { endpoint: input.endpoint },
    };
    const { error, response } = input.enabled
      ? await client.PUT("/v1/me/push", options)
      : await client.DELETE("/v1/me/push", options);
    if (response.status === 204) return { ok: true };
    if (response.status === 401) return { ok: false, message: MESSAGES.sessionExpired, expired: true };
    return { ok: false, message: extractErrorDetail(error, MESSAGES.generic) };
  });
}

// ---------------------------------------------------------------------------
// 17. Voice calls
// ---------------------------------------------------------------------------
export interface CallIce {
  relayOnly: boolean;
  iceServers: Array<{ urls: string[]; username?: string; credential?: string }>;
}

export async function getCallConfig(
  client: ApiClient,
  input: { cookieHeader: string | null },
): Promise<FlowResult<{ enabled: boolean }>> {
  return attempt(async (): Promise<FlowResult<{ enabled: boolean }>> => {
    const { data, error, response } = await client.GET("/v1/calls/config", {
      headers: requestHeaders(input.cookieHeader),
    });
    if (response.status === 200 && data) return { ok: true, enabled: data.enabled };
    if (response.status === 401) return { ok: false, message: MESSAGES.sessionExpired, expired: true };
    return { ok: false, message: extractErrorDetail(error, MESSAGES.generic) };
  });
}

export async function createCallIceServers(
  client: ApiClient,
  input: { origin: string; cookieHeader: string | null; csrfToken: string; callId: string },
): Promise<FlowResult<CallIce>> {
  return attempt(async (): Promise<FlowResult<CallIce>> => {
    const { data, error, response } = await client.POST("/v1/calls/{callId}/ice", {
      params: { path: { callId: input.callId } },
      headers: requestHeaders(input.cookieHeader, input.origin, input.csrfToken),
    });
    if (response.status === 200 && data) return { ok: true, iceServers: data.iceServers, relayOnly: data.relayOnly };
    if (response.status === 401) return { ok: false, message: MESSAGES.sessionExpired, expired: true };
    return { ok: false, message: extractErrorDetail(error, MESSAGES.generic) };
  });
}

// ---------------------------------------------------------------------------
// 18. Photos and voice notes
// ---------------------------------------------------------------------------
export async function getFileConfig(
  client: ApiClient,
  input: { cookieHeader: string | null },
): Promise<FlowResult<{ enabled: boolean }>> {
  return attempt(async (): Promise<FlowResult<{ enabled: boolean }>> => {
    const { data, error, response } = await client.GET("/v1/files/config", { headers: requestHeaders(input.cookieHeader) });
    if (response.status === 200 && data) return { ok: true, enabled: data.enabled };
    if (response.status === 401) return { ok: false, message: MESSAGES.sessionExpired, expired: true };
    return { ok: false, message: extractErrorDetail(error, MESSAGES.generic) };
  });
}

/** A one-minute link to upload one encrypted file of exactly `size` bytes. */
export async function createFile(
  client: ApiClient,
  input: { origin: string; cookieHeader: string | null; csrfToken: string; conversationId: string; fileId: string; size: number },
): Promise<FlowResult<{ url: string }>> {
  return attempt(async (): Promise<FlowResult<{ url: string }>> => {
    const { data, error, response } = await client.POST("/v1/conversations/{id}/files", {
      params: { path: { id: input.conversationId } },
      headers: requestHeaders(input.cookieHeader, input.origin, input.csrfToken),
      body: { id: input.fileId, size: input.size },
    });
    if (response.status === 201 && data) return { ok: true, url: data.url };
    if (response.status === 401) return { ok: false, message: MESSAGES.sessionExpired, expired: true };
    // As for messages: a blocked sender must not learn they were blocked.
    if (response.status === 403) return { ok: false, message: "Not delivered." };
    return { ok: false, message: extractErrorDetail(error, MESSAGES.generic) };
  });
}

// ---------------------------------------------------------------------------
// Reports (M20a)
// ---------------------------------------------------------------------------
interface WriteAuth {
  origin: string;
  cookieHeader: string | null;
  csrfToken: string;
}

export async function reportUser(
  client: ApiClient,
  input: WriteAuth & { username: string; report: components["schemas"]["ReportRequest"] },
): Promise<FlowResult> {
  return attempt(async (): Promise<FlowResult> => {
    const { error, response } = await client.POST("/v1/users/{username}/report", {
      headers: requestHeaders(input.cookieHeader, input.origin, input.csrfToken),
      params: { path: { username: input.username.trim() } },
      body: input.report,
    });
    if (response.status === 204) return { ok: true };
    if (response.status === 401) return { ok: false, message: MESSAGES.sessionExpired, expired: true };
    if (response.status === 404) return { ok: false, message: "This account no longer exists." };
    if (response.status === 400 || response.status === 429) {
      return { ok: false, message: extractErrorDetail(error, MESSAGES.generic) };
    }
    return { ok: false, message: response.status === 403 ? MESSAGES.refused : MESSAGES.generic };
  });
}

/** `reports` is null for everyone but the owner. */
export async function listReports(
  client: ApiClient,
  input: { cookieHeader: string | null },
): Promise<FlowResult<{ reports: components["schemas"]["Report"][] | null }>> {
  return attempt(async (): Promise<FlowResult<{ reports: components["schemas"]["Report"][] | null }>> => {
    const { data, response } = await client.GET("/v1/reports", { headers: requestHeaders(input.cookieHeader) });
    if (response.status === 200 && data) return { ok: true, reports: data.reports };
    if (response.status === 404) return { ok: true, reports: null };
    if (response.status === 401) return { ok: false, message: MESSAGES.sessionExpired, expired: true };
    return { ok: false, message: MESSAGES.generic };
  });
}

export async function resolveReport(client: ApiClient, input: WriteAuth & { id: string }): Promise<FlowResult> {
  return attempt(async (): Promise<FlowResult> => {
    const { response } = await client.POST("/v1/reports/{id}/resolve", {
      headers: requestHeaders(input.cookieHeader, input.origin, input.csrfToken),
      params: { path: { id: input.id } },
    });
    if (response.status === 204) return { ok: true };
    if (response.status === 401) return { ok: false, message: MESSAGES.sessionExpired, expired: true };
    return { ok: false, message: MESSAGES.generic };
  });
}

export async function setReportedSuspended(client: ApiClient, input: WriteAuth & { id: string; suspend: boolean }): Promise<FlowResult> {
  return attempt(async (): Promise<FlowResult> => {
    const path = input.suspend ? "/v1/reports/{id}/suspend" : "/v1/reports/{id}/unsuspend";
    const { response } = await client.POST(path, {
      headers: requestHeaders(input.cookieHeader, input.origin, input.csrfToken),
      params: { path: { id: input.id } },
    });
    if (response.status === 204) return { ok: true };
    if (response.status === 400) return { ok: false, message: "You can’t suspend your own account." };
    if (response.status === 401) return { ok: false, message: MESSAGES.sessionExpired, expired: true };
    return { ok: false, message: MESSAGES.generic };
  });
}
