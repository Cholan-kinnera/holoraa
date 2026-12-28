"use server";

import { CHAT_THEMES, CHAT_WALLPAPERS, NICKNAME_MAX, type ChatTheme, type ChatWallpaper } from "@/lib/messaging/look";
import { revalidatePath } from "next/cache";

import { readApiBaseUrl } from "@/lib/api/client";
import { currentCookieHeader, getSession, readOnlyContext, requestContext } from "@/lib/auth/server";
import type { UserSummary } from "@/lib/auth/flows";
import { validateUsername } from "@/lib/auth/validation";
import { groupConversation } from "@/lib/messaging/groups";

import { getGroupAction, getGroupsAction } from "./groupActions";
import {
  acceptMessageRequest,
  blockUser,
  declineMessageRequest,
  deleteDevice,
  deleteMessage,
  getBlockedUsers,
  getReactions,
  setReaction,
  setTempChat,
  setChatLook,
  setNickname,
  setConversationPreferences,
  type ServerReaction,
  getConversation,
  getConversationDevices,
  getChatNotices,
  getKept,
  setKept,
  getMessages,
  getMySettings,
  getPushKey,
  createFile,
  getCallConfig,
  getFileConfig,
  createCallIceServers,
  type CallIce,
  setPushSubscription,
  getOrCreateDirectConversation,
  issueRealtimeTicket,
  listConversations,
  markConversationDelivered,
  markConversationRead,
  markMessageDelivered,
  publishDevice,
  sendMessage,
  unblockUser,
  updateMySettings,
  type Conversation,
  type FlowResult,
  type Device,
  type ChatNotice,
  type Message,
  type UserSettings,
} from "@/lib/messaging/flows";
import {
  validateEnvelope,
  validatePaginationLimit,
  validatePushEndpoint,
  validateSequenceNum,
  validateUuid,
} from "@/lib/messaging/validation";

/** Derives the WebSocket URL securely from the server environment. Defaults to relative /v1/realtime/ws for same-origin proxy. */
function resolveWsUrl(): string {
  const explicitWs = process.env.HOLORAA_WS_URL?.trim();
  if (explicitWs) {
    return explicitWs;
  }
  return "/v1/realtime/ws";
}

/** 1. Lists all direct conversations for the signed-in user. */
export async function getConversationsAction(): Promise<FlowResult<{ conversations: Conversation[] }>> {
  const context = await readOnlyContext();
  if (!context.ok) {
    return { ok: false, message: context.message };
  }
  const cookieHeader = await currentCookieHeader();
  const [direct, groups] = await Promise.all([listConversations(context.client, { cookieHeader }), getGroupsAction()]);
  if (!direct.ok) return direct;
  if (!groups.ok) return groups;
  const session = await getSession();
  if (session.state !== "signed-in") return direct;
  return { ok: true, conversations: [...direct.conversations, ...groups.groups.map((g) => groupConversation(g, session.user.id))] };
}

/** 2. Starts or retrieves a canonical direct conversation with target username. */
export async function getOrCreateDirectConversationAction(
  targetUsername: string,
): Promise<FlowResult<{ conversation: Conversation; created: boolean }>> {
  const usernameError = validateUsername(targetUsername);
  if (usernameError) {
    return { ok: false, message: usernameError };
  }

  const context = await requestContext();
  if (!context.ok) {
    return { ok: false, message: context.message };
  }

  const session = await getSession();
  if (session.state !== "signed-in") {
    return { ok: false, message: "Your session has ended. Sign in again to continue.", expired: true };
  }

  const cookieHeader = await currentCookieHeader();
  const res = await getOrCreateDirectConversation(context.client, {
    origin: context.origin,
    cookieHeader,
    csrfToken: session.csrfToken,
    targetUsername,
  });

  if (res.ok && res.created) {
    revalidatePath("/app", "layout");
  }
  return res;
}

/** 3. Retrieves metadata for a specific conversation. */
export async function getConversationAction(
  conversationId: string,
): Promise<FlowResult<{ conversation: Conversation }>> {
  const uuidError = validateUuid(conversationId, "conversation ID");
  if (uuidError) {
    return { ok: false, message: uuidError };
  }

  const context = await readOnlyContext();
  if (!context.ok) {
    return { ok: false, message: context.message };
  }
  const cookieHeader = await currentCookieHeader();
  const direct = await getConversation(context.client, { cookieHeader, conversationId });
  if (direct.ok || direct.expired) return direct;
  const group = await getGroupAction(conversationId);
  const session = await getSession();
  return group.ok && session.state === "signed-in"
    ? { ok: true, conversation: groupConversation(group.group, session.user.id) }
    : direct;
}

/** 4. Accepts an incoming message request. */
export async function acceptMessageRequestAction(
  conversationId: string,
): Promise<FlowResult<{ conversation: Conversation }>> {
  const uuidError = validateUuid(conversationId, "conversation ID");
  if (uuidError) {
    return { ok: false, message: uuidError };
  }

  const context = await requestContext();
  if (!context.ok) {
    return { ok: false, message: context.message };
  }

  const session = await getSession();
  if (session.state !== "signed-in") {
    return { ok: false, message: "Your session has ended. Sign in again to continue.", expired: true };
  }

  const cookieHeader = await currentCookieHeader();
  const res = await acceptMessageRequest(context.client, {
    origin: context.origin,
    cookieHeader,
    csrfToken: session.csrfToken,
    conversationId,
  });

  if (res.ok) {
    revalidatePath("/app", "layout");
  }
  return res;
}

/** 5. Declines an incoming message request (terminal for MVP). */
export async function declineMessageRequestAction(
  conversationId: string,
): Promise<FlowResult<{ conversation: Conversation }>> {
  const uuidError = validateUuid(conversationId, "conversation ID");
  if (uuidError) {
    return { ok: false, message: uuidError };
  }

  const context = await requestContext();
  if (!context.ok) {
    return { ok: false, message: context.message };
  }

  const session = await getSession();
  if (session.state !== "signed-in") {
    return { ok: false, message: "Your session has ended. Sign in again to continue.", expired: true };
  }

  const cookieHeader = await currentCookieHeader();
  const res = await declineMessageRequest(context.client, {
    origin: context.origin,
    cookieHeader,
    csrfToken: session.csrfToken,
    conversationId,
  });

  if (res.ok) {
    revalidatePath("/app", "layout");
  }
  return res;
}

/** 6. Retrieves keyset-paginated messages for a conversation. */
export async function getMessagesAction(
  conversationId: string,
  options?: { before?: string; after?: string; limit?: number },
): Promise<FlowResult<{ messages: Message[]; hasMore: boolean }>> {
  const convUuidError = validateUuid(conversationId, "conversation ID");
  if (convUuidError) {
    return { ok: false, message: convUuidError };
  }
  if (options?.before) {
    const beforeError = validateUuid(options.before, "before message ID");
    if (beforeError) return { ok: false, message: beforeError };
  }
  if (options?.after) {
    const afterError = validateUuid(options.after, "after message ID");
    if (afterError) return { ok: false, message: afterError, invalidCursor: true };
  }
  const limitError = validatePaginationLimit(options?.limit);
  if (limitError) {
    return { ok: false, message: limitError };
  }

  const context = await readOnlyContext();
  if (!context.ok) {
    return { ok: false, message: context.message };
  }
  const cookieHeader = await currentCookieHeader();
  return getMessages(context.client, {
    cookieHeader,
    conversationId,
    before: options?.before,
    after: options?.after,
    limit: options?.limit,
  });
}

/** 7. Sends a message via REST fallback. */
export async function sendMessageAction(
  conversationId: string,
  clientMessageId: string,
  content: string,
  temporary?: boolean,
  /** Its photo or voice note was uploaded under clientMessageId. */
  withFile?: boolean,
): Promise<FlowResult<{ message: Message }>> {
  const convUuidError = validateUuid(conversationId, "conversation ID");
  if (convUuidError) {
    return { ok: false, message: convUuidError };
  }
  const clientUuidError = validateUuid(clientMessageId, "client message ID");
  if (clientUuidError) {
    return { ok: false, message: clientUuidError };
  }
  // The browser encrypts before calling this; only envelopes are sent on.
  const contentError = validateEnvelope(content);
  if (contentError) {
    return { ok: false, message: contentError };
  }

  const context = await requestContext();
  if (!context.ok) {
    return { ok: false, message: context.message };
  }

  const session = await getSession();
  if (session.state !== "signed-in") {
    return { ok: false, message: "Your session has ended. Sign in again to continue.", expired: true };
  }

  const cookieHeader = await currentCookieHeader();
  return sendMessage(context.client, {
    origin: context.origin,
    cookieHeader,
    csrfToken: session.csrfToken,
    conversationId,
    clientMessageId,
    content,
    temporary: temporary === true,
    fileId: withFile === true ? clientMessageId : undefined,
  });
}

/** 8. Advances the monotonic read watermark. */
export async function markConversationReadAction(
  conversationId: string,
  messageId: string,
): Promise<FlowResult> {
  const convUuidError = validateUuid(conversationId, "conversation ID");
  if (convUuidError) {
    return { ok: false, message: convUuidError };
  }
  const msgUuidError = validateUuid(messageId, "message ID");
  if (msgUuidError) {
    return { ok: false, message: msgUuidError };
  }

  const context = await requestContext();
  if (!context.ok) {
    return { ok: false, message: context.message };
  }

  const session = await getSession();
  if (session.state !== "signed-in") {
    return { ok: false, message: "Your session has ended. Sign in again to continue.", expired: true };
  }

  const cookieHeader = await currentCookieHeader();
  return markConversationRead(context.client, {
    origin: context.origin,
    cookieHeader,
    csrfToken: session.csrfToken,
    conversationId,
    messageId,
  });
}

/** 9. Sends a client delivery acknowledgment for a message. */
export async function markMessageDeliveredAction(
  conversationId: string,
  messageId: string,
): Promise<FlowResult> {
  const convUuidError = validateUuid(conversationId, "conversation ID");
  if (convUuidError) {
    return { ok: false, message: convUuidError };
  }
  const msgUuidError = validateUuid(messageId, "message ID");
  if (msgUuidError) {
    return { ok: false, message: msgUuidError };
  }

  const context = await requestContext();
  if (!context.ok) {
    return { ok: false, message: context.message };
  }

  const session = await getSession();
  if (session.state !== "signed-in") {
    return { ok: false, message: "Your session has ended. Sign in again to continue.", expired: true };
  }

  const cookieHeader = await currentCookieHeader();
  return markMessageDelivered(context.client, {
    origin: context.origin,
    cookieHeader,
    csrfToken: session.csrfToken,
    conversationId,
    messageId,
  });
}

/** 9a. Deletes one of the caller's own messages for everyone. */
export async function deleteMessageAction(conversationId: string, messageId: string): Promise<FlowResult> {
  const invalid = validateUuid(conversationId, "conversation ID") ?? validateUuid(messageId, "message ID");
  if (invalid) {
    return { ok: false, message: invalid };
  }
  const context = await requestContext();
  if (!context.ok) {
    return { ok: false, message: context.message };
  }
  const session = await getSession();
  if (session.state !== "signed-in") {
    return { ok: false, message: "Your session has ended. Sign in again to continue.", expired: true };
  }
  return deleteMessage(context.client, {
    origin: context.origin,
    cookieHeader: await currentCookieHeader(),
    csrfToken: session.csrfToken,
    conversationId,
    messageId,
  });
}

/** 9b. Monotonically acknowledges incoming messages delivered up to a sequence number. */
export async function markConversationDeliveredAction(
  conversationId: string,
  sequenceNum: number,
): Promise<FlowResult> {
  const convUuidError = validateUuid(conversationId, "conversation ID");
  if (convUuidError) {
    return { ok: false, message: convUuidError };
  }
  const seqError = validateSequenceNum(sequenceNum);
  if (seqError) {
    return { ok: false, message: seqError };
  }

  const context = await requestContext();
  if (!context.ok) {
    return { ok: false, message: context.message };
  }

  const session = await getSession();
  if (session.state !== "signed-in") {
    return { ok: false, message: "Your session has ended. Sign in again to continue.", expired: true };
  }

  const cookieHeader = await currentCookieHeader();
  return markConversationDelivered(context.client, {
    origin: context.origin,
    cookieHeader,
    csrfToken: session.csrfToken,
    conversationId,
    sequenceNum,
  });
}

/** 10. Blocks a user directionally. */
export async function blockUserAction(username: string): Promise<FlowResult> {
  const usernameError = validateUsername(username);
  if (usernameError) {
    return { ok: false, message: usernameError };
  }

  const context = await requestContext();
  if (!context.ok) {
    return { ok: false, message: context.message };
  }

  const session = await getSession();
  if (session.state !== "signed-in") {
    return { ok: false, message: "Your session has ended. Sign in again to continue.", expired: true };
  }

  const cookieHeader = await currentCookieHeader();
  const res = await blockUser(context.client, {
    origin: context.origin,
    cookieHeader,
    csrfToken: session.csrfToken,
    username,
  });

  if (res.ok) {
    revalidatePath("/app", "layout");
  }
  return res;
}

/** The people the caller has blocked. */
export async function getBlockedUsersAction(): Promise<FlowResult<{ users: UserSummary[] }>> {
  const context = await readOnlyContext();
  if (!context.ok) {
    return { ok: false, message: context.message };
  }
  return getBlockedUsers(context.client, { cookieHeader: await currentCookieHeader() });
}

/** 11. Unblocks a user. */
export async function unblockUserAction(username: string): Promise<FlowResult> {
  const usernameError = validateUsername(username);
  if (usernameError) {
    return { ok: false, message: usernameError };
  }

  const context = await requestContext();
  if (!context.ok) {
    return { ok: false, message: context.message };
  }

  const session = await getSession();
  if (session.state !== "signed-in") {
    return { ok: false, message: "Your session has ended. Sign in again to continue.", expired: true };
  }

  const cookieHeader = await currentCookieHeader();
  const res = await unblockUser(context.client, {
    origin: context.origin,
    cookieHeader,
    csrfToken: session.csrfToken,
    username,
  });

  if (res.ok) {
    revalidatePath("/app", "layout");
  }
  return res;
}

/** 12. Issues a single-use 60s ticket for WebSocket upgrade and resolves the WS URL. */
export async function issueRealtimeTicketAction(): Promise<
  FlowResult<{ ticket: string; expiresIn: number; wsUrl: string }>
> {
  const baseUrl = readApiBaseUrl();
  if (baseUrl === null) {
    return { ok: false, message: "Realtime messaging is not configured on this server." };
  }

  const context = await requestContext();
  if (!context.ok) {
    return { ok: false, message: context.message };
  }

  const session = await getSession();
  // An API that can't be reached is not a sign-out: the socket must keep retrying.
  if (session.state === "unavailable") {
    return { ok: false, message: "Can’t reach Holoraa right now. Retrying." };
  }
  if (session.state !== "signed-in") {
    return { ok: false, message: "Your session has ended. Sign in again to continue.", expired: true };
  }

  const cookieHeader = await currentCookieHeader();
  const res = await issueRealtimeTicket(context.client, {
    origin: context.origin,
    cookieHeader,
    csrfToken: session.csrfToken,
  });

  if (!res.ok) {
    return res;
  }

  return {
    ok: true,
    ticket: res.ticket,
    expiresIn: res.expiresIn,
    wsUrl: resolveWsUrl(),
  };
}

/** 13. Retrieves user settings (e.g. read receipts). */
export async function getMySettingsAction(): Promise<FlowResult<{ settings: UserSettings }>> {
  const context = await readOnlyContext();
  if (!context.ok) {
    return { ok: false, message: context.message };
  }
  const cookieHeader = await currentCookieHeader();
  return getMySettings(context.client, { cookieHeader });
}

/** 14. Updates user settings (e.g. toggling read receipts). */
export async function updateMySettingsAction(values: {
  readReceiptsEnabled?: boolean;
  showLastSeen?: boolean;
}): Promise<FlowResult<{ settings: UserSettings }>> {
  const given = [values?.readReceiptsEnabled, values?.showLastSeen].filter((v) => v !== undefined);
  if (given.length === 0 || given.some((v) => typeof v !== "boolean")) {
    return { ok: false, message: "Settings must be boolean values." };
  }

  const context = await requestContext();
  if (!context.ok) {
    return { ok: false, message: context.message };
  }

  const session = await getSession();
  if (session.state !== "signed-in") {
    return { ok: false, message: "Your session has ended. Sign in again to continue.", expired: true };
  }

  const cookieHeader = await currentCookieHeader();
  return updateMySettings(context.client, {
    origin: context.origin,
    cookieHeader,
    csrfToken: session.csrfToken,
    readReceiptsEnabled: values.readReceiptsEnabled,
    showLastSeen: values.showLastSeen,
  });
}

/** Publishes this browser's public encryption keys (ADR 0011). */
export async function publishDeviceAction(keys: {
  identityKey: string;
  encKey: string;
  encKeyId: number;
  encKeySig: string;
}): Promise<FlowResult<{ device: Device }>> {
  const b64u = /^[A-Za-z0-9_-]{1,128}$/;
  if (![keys.identityKey, keys.encKey, keys.encKeySig].every((k) => b64u.test(k)) || !Number.isInteger(keys.encKeyId) || keys.encKeyId < 1) {
    return { ok: false, message: "Invalid device keys." };
  }
  const context = await requestContext();
  if (!context.ok) {
    return { ok: false, message: context.message };
  }
  const session = await getSession();
  if (session.state !== "signed-in") {
    return { ok: false, message: "Your session has ended. Sign in again to continue.", expired: true };
  }
  return publishDevice(context.client, {
    origin: context.origin,
    cookieHeader: await currentCookieHeader(),
    csrfToken: session.csrfToken,
    keys,
  });
}

/** Lists the public keys of both people's devices in a conversation. */
export async function getConversationDevicesAction(conversationId: string): Promise<FlowResult<{ devices: Device[] }>> {
  const invalid = validateUuid(conversationId, "conversation ID");
  if (invalid) {
    return { ok: false, message: invalid };
  }
  const context = await readOnlyContext();
  if (!context.ok) {
    return { ok: false, message: context.message };
  }
  return getConversationDevices(context.client, { cookieHeader: await currentCookieHeader(), conversationId });
}

/** Removes one of your own devices from the server (sign out). */
export async function deleteDeviceAction(deviceId: string): Promise<FlowResult> {
  const invalid = validateUuid(deviceId, "device ID");
  if (invalid) {
    return { ok: false, message: invalid };
  }
  const context = await requestContext();
  if (!context.ok) {
    return { ok: false, message: context.message };
  }
  const session = await getSession();
  if (session.state !== "signed-in") {
    return { ok: true };
  }
  return deleteDevice(context.client, {
    origin: context.origin,
    cookieHeader: await currentCookieHeader(),
    csrfToken: session.csrfToken,
    deviceId,
  });
}

export async function getReactionsAction(conversationId: string): Promise<FlowResult<{ reactions: ServerReaction[] }>> {
  const invalid = validateUuid(conversationId, "conversation ID");
  if (invalid) {
    return { ok: false, message: invalid };
  }
  const context = await readOnlyContext();
  if (!context.ok) {
    return { ok: false, message: context.message };
  }
  return getReactions(context.client, { cookieHeader: await currentCookieHeader(), conversationId });
}

async function writeReaction(
  conversationId: string,
  messageId: string,
  reaction: { clientReactionId: string; content: string } | null,
): Promise<FlowResult> {
  const invalid = validateUuid(conversationId, "conversation ID") ?? validateUuid(messageId, "message ID");
  if (invalid) {
    return { ok: false, message: invalid };
  }
  const context = await requestContext();
  if (!context.ok) {
    return { ok: false, message: context.message };
  }
  const session = await getSession();
  if (session.state !== "signed-in") {
    return { ok: false, message: "Your session has ended. Sign in again to continue.", expired: true };
  }
  return setReaction(context.client, {
    origin: context.origin,
    cookieHeader: await currentCookieHeader(),
    csrfToken: session.csrfToken,
    conversationId,
    messageId,
    reaction,
  });
}

export async function putReactionAction(
  conversationId: string,
  messageId: string,
  clientReactionId: string,
  content: string,
): Promise<FlowResult> {
  const invalid = validateUuid(clientReactionId, "reaction ID");
  if (invalid || typeof content !== "string" || content.length > 32768) {
    return { ok: false, message: invalid ?? "Reaction is too large." };
  }
  return writeReaction(conversationId, messageId, { clientReactionId, content });
}

export async function deleteReactionAction(conversationId: string, messageId: string): Promise<FlowResult> {
  return writeReaction(conversationId, messageId, null);
}

export async function setTempChatAction(conversationId: string, enabled: boolean): Promise<FlowResult> {
  const invalid = validateUuid(conversationId, "conversation ID");
  if (invalid || typeof enabled !== "boolean") {
    return { ok: false, message: invalid ?? "Temp chat is either on or off." };
  }
  const context = await requestContext();
  if (!context.ok) {
    return { ok: false, message: context.message };
  }
  const session = await getSession();
  if (session.state !== "signed-in") {
    return { ok: false, message: "Your session has ended. Sign in again to continue.", expired: true };
  }
  return setTempChat(context.client, {
    origin: context.origin,
    cookieHeader: await currentCookieHeader(),
    csrfToken: session.csrfToken,
    conversationId,
    enabled,
  });
}

/** Pins or mutes a chat for the caller only. */
export async function setConversationPreferencesAction(
  conversationId: string,
  pinned?: boolean,
  muted?: boolean,
): Promise<FlowResult> {
  const invalid = validateUuid(conversationId, "conversation ID");
  const flag = (v: unknown) => v === undefined || v === null || typeof v === "boolean";
  if (invalid || !flag(pinned) || !flag(muted) || (typeof pinned !== "boolean" && typeof muted !== "boolean")) {
    return { ok: false, message: invalid ?? "Pin and mute are either on or off." };
  }
  const context = await requestContext();
  if (!context.ok) {
    return { ok: false, message: context.message };
  }
  const session = await getSession();
  if (session.state !== "signed-in") {
    return { ok: false, message: "Your session has ended. Sign in again to continue.", expired: true };
  }
  return setConversationPreferences(context.client, {
    origin: context.origin,
    cookieHeader: await currentCookieHeader(),
    csrfToken: session.csrfToken,
    conversationId,
    // A server action turns a missing argument into null.
    pinned: pinned ?? undefined,
    muted: muted ?? undefined,
  });
}

/** The server's public key for Web Push subscriptions. */
export async function getPushKeyAction(): Promise<FlowResult<{ publicKey: string }>> {
  const context = await readOnlyContext();
  if (!context.ok) {
    return { ok: false, message: context.message };
  }
  return getPushKey(context.client, { cookieHeader: await currentCookieHeader() });
}

async function changePush(endpoint: string, enabled: boolean): Promise<FlowResult> {
  const endpointError = validatePushEndpoint(endpoint);
  if (endpointError) {
    return { ok: false, message: endpointError };
  }

  const context = await requestContext();
  if (!context.ok) {
    return { ok: false, message: context.message };
  }

  const session = await getSession();
  if (session.state !== "signed-in") {
    return { ok: false, message: "Your session has ended. Sign in again to continue.", expired: true };
  }

  return setPushSubscription(context.client, {
    origin: context.origin,
    cookieHeader: await currentCookieHeader(),
    csrfToken: session.csrfToken,
    endpoint,
    enabled,
  });
}

export async function putPushAction(endpoint: string): Promise<FlowResult> {
  return changePush(endpoint, true);
}

export async function deletePushAction(endpoint: string): Promise<FlowResult> {
  return changePush(endpoint, false);
}

async function writeKept(conversationId: string, messageId: string, kept: boolean): Promise<FlowResult> {
  const invalid = validateUuid(conversationId, "conversation ID") ?? validateUuid(messageId, "message ID");
  if (invalid) {
    return { ok: false, message: invalid };
  }
  const context = await requestContext();
  if (!context.ok) {
    return { ok: false, message: context.message };
  }
  const session = await getSession();
  if (session.state !== "signed-in") {
    return { ok: false, message: "Your session has ended. Sign in again to continue.", expired: true };
  }
  return setKept(context.client, {
    origin: context.origin,
    cookieHeader: await currentCookieHeader(),
    csrfToken: session.csrfToken,
    conversationId,
    messageId,
    kept,
  });
}

/** Keeps a message in Our Holorie, for both people. */
export async function keepMessageAction(conversationId: string, messageId: string): Promise<FlowResult> {
  return writeKept(conversationId, messageId, true);
}

export async function unkeepMessageAction(conversationId: string, messageId: string): Promise<FlowResult> {
  return writeKept(conversationId, messageId, false);
}

export async function getKeptAction(conversationId: string): Promise<FlowResult<{ messages: Message[] }>> {
  const invalid = validateUuid(conversationId, "conversation ID");
  if (invalid) {
    return { ok: false, message: invalid };
  }
  const context = await readOnlyContext();
  if (!context.ok) {
    return { ok: false, message: context.message };
  }
  return getKept(context.client, { cookieHeader: await currentCookieHeader(), conversationId });
}

/** Who changed the chat's theme or wallpaper, newest first. */
export async function getChatNoticesAction(conversationId: string): Promise<FlowResult<{ notices: ChatNotice[] }>> {
  const invalid = validateUuid(conversationId, "conversation ID");
  if (invalid) {
    return { ok: false, message: invalid };
  }
  const context = await readOnlyContext();
  if (!context.ok) {
    return { ok: false, message: context.message };
  }
  return getChatNotices(context.client, { cookieHeader: await currentCookieHeader(), conversationId });
}

/** Whether this server offers voice calls. */
export async function getCallConfigAction(): Promise<FlowResult<{ enabled: boolean }>> {
  const context = await readOnlyContext();
  if (!context.ok) {
    return { ok: false, message: context.message };
  }
  return getCallConfig(context.client, { cookieHeader: await currentCookieHeader() });
}

/** Short-lived relay credentials for a call that was accepted. */
export async function createCallIceAction(callId: string): Promise<FlowResult<CallIce>> {
  const uuidError = validateUuid(callId, "call ID");
  if (uuidError) {
    return { ok: false, message: uuidError };
  }

  const context = await requestContext();
  if (!context.ok) {
    return { ok: false, message: context.message };
  }

  const session = await getSession();
  if (session.state !== "signed-in") {
    return { ok: false, message: "Your session has ended. Sign in again to continue.", expired: true };
  }

  return createCallIceServers(context.client, {
    origin: context.origin,
    cookieHeader: await currentCookieHeader(),
    csrfToken: session.csrfToken,
    callId,
  });
}

export async function setNicknameAction(conversationId: string, nickname: string): Promise<FlowResult> {
  const invalid = validateUuid(conversationId, "conversation ID");
  if (invalid || typeof nickname !== "string" || [...nickname].length > NICKNAME_MAX) {
    return { ok: false, message: invalid ?? `Use at most ${NICKNAME_MAX} characters.` };
  }
  const context = await requestContext();
  if (!context.ok) {
    return { ok: false, message: context.message };
  }
  const session = await getSession();
  if (session.state !== "signed-in") {
    return { ok: false, message: "Your session has ended. Sign in again to continue.", expired: true };
  }
  return setNickname(context.client, {
    origin: context.origin,
    cookieHeader: await currentCookieHeader(),
    csrfToken: session.csrfToken,
    conversationId,
    nickname,
  });
}

export async function setChatLookAction(conversationId: string, theme: ChatTheme, wallpaper: ChatWallpaper): Promise<FlowResult> {
  const invalid = validateUuid(conversationId, "conversation ID");
  if (invalid || !CHAT_THEMES.some((t) => t.id === theme) || !CHAT_WALLPAPERS.some((w) => w.id === wallpaper)) {
    return { ok: false, message: invalid ?? "Choose one of the looks." };
  }
  const context = await requestContext();
  if (!context.ok) {
    return { ok: false, message: context.message };
  }
  const session = await getSession();
  if (session.state !== "signed-in") {
    return { ok: false, message: "Your session has ended. Sign in again to continue.", expired: true };
  }
  return setChatLook(context.client, {
    origin: context.origin,
    cookieHeader: await currentCookieHeader(),
    csrfToken: session.csrfToken,
    conversationId,
    theme,
    wallpaper,
  });
}

/** Whether this server offers photos and voice notes. */
export async function getFileConfigAction(): Promise<FlowResult<{ enabled: boolean }>> {
  const context = await readOnlyContext();
  if (!context.ok) {
    return { ok: false, message: context.message };
  }
  return getFileConfig(context.client, { cookieHeader: await currentCookieHeader() });
}

/** A one-minute link to upload one encrypted photo or voice note. */
export async function createFileAction(conversationId: string, fileId: string, size: number): Promise<FlowResult<{ url: string }>> {
  const invalid = validateUuid(conversationId, "conversation ID") ?? validateUuid(fileId, "file ID");
  if (invalid) return { ok: false, message: invalid };
  if (!Number.isInteger(size) || size < 1 || size > 5 * 1024 * 1024) return { ok: false, message: "That file is too large." };
  const context = await requestContext();
  if (!context.ok) {
    return { ok: false, message: context.message };
  }
  const session = await getSession();
  if (session.state !== "signed-in") {
    return { ok: false, message: "Your session has ended. Sign in again to continue.", expired: true };
  }
  return createFile(context.client, {
    origin: context.origin,
    cookieHeader: await currentCookieHeader(),
    csrfToken: session.csrfToken,
    conversationId,
    fileId,
    size,
  });
}
