/**
 * Realtime WebSocket types matching the Holoraa backend protocol
 * and contracts in contracts/events/*.json.
 */

import type { ChatNotice } from "./flows";
import type { ChatTheme, ChatWallpaper } from "./look";

export const REALTIME_SUBPROTOCOL_BASE = "holoraa" as const;
export const REALTIME_TICKET_SUBPROTOCOL_PREFIX = "holoraa-ticket." as const;

export type RealtimeConnectionState =
  | "IDLE"
  | "ACQUIRING_TICKET"
  | "CONNECTING"
  | "CONNECTED"
  | "RECONNECTING"
  | "DISCONNECTED";

export interface RealtimeEnvelope<T = unknown> {
  v: 1;
  id: string;
  type: string;
  timestamp: string;
  payload: T;
}

export interface ConnectionReadyPayload {
  userId: string;
  serverTime: string;
  activeConversations: string[];
  presence?: PresenceUpdatedPayload[];
}

export interface MessageCreatedPayload {
  messageId: string;
  conversationId: string;
  senderId: string;
  clientMessageId: string;
  content: string;
  sequenceNum: number;
  createdAt: string;
  /** Deleted when either person leaves the chat. */
  temporary?: boolean;
}

export interface MessageDeliveredPayload {
  conversationId: string;
  messageId: string;
  sequenceNum?: number;
  userId?: string;
}

export interface MessageReadPayload {
  conversationId: string;
  userId: string;
  messageId: string;
  sequenceNum: number;
  fromSequenceNum?: number;
  readAt: string;
}

/** Own-device read sync: the user's private read watermark advanced (never sent to the peer). */
export interface ConversationReadPayload {
  conversationId: string;
  messageId: string;
  sequenceNum: number;
  readAt: string;
}

export interface ConversationUpdatedPayload {
  conversationId: string;
  status: "pending" | "accepted" | "declined";
  updatedAt: string;
  lastMessage?: {
    id: string;
    senderId: string;
    clientMessageId: string;
    content: string;
    createdAt: string;
  } | null;
}

export interface MessageDeletedPayload {
  conversationId: string;
  messageId: string;
  sequenceNum?: number;
}

export interface PresenceUpdatedPayload {
  userId: string;
  status: string;
  lastSeenAt: string | null;
}

export interface ReactionUpdatedPayload {
  conversationId: string;
  messageId: string;
  userId: string;
  clientReactionId: string | null;
  content: string | null;
}

export interface TypingPayload {
  conversationId: string;
  userId: string;
}

export type CallEndReason =
  | "hangup"
  | "declined"
  | "cancelled"
  | "unanswered"
  | "busy"
  | "unavailable"
  | "limit"
  | "elsewhere"
  | "failed";

/** What this device sends for a step of a call (contracts/events/call.signal.json). */
export interface CallSignal {
  conversationId: string;
  callId: string;
  kind: "invite" | "accept" | "offer" | "answer" | "end";
  /** offer and answer only. */
  data?: string;
  /** end only. */
  reason?: CallEndReason;
}

export interface CallSignalPayload extends CallSignal {
  fromUserId: string;
}

/** What this device sends for a hangout (contracts/events/hangout.signal.json). */
export interface HangoutSignal {
  conversationId: string;
  kind: "join" | "leave" | "offer" | "answer";
  /** Mine, new each time I join. */
  joinId: string;
  /** offer and answer only. */
  toUserId?: string;
  data?: string;
}

export type HangoutEndReason = "full" | "busy" | "limit" | "unavailable" | "elsewhere" | "hangup";

export interface HangoutSignalPayload {
  conversationId: string;
  kind: "offer" | "answer" | "end";
  /** Mine. */
  joinId: string;
  fromUserId?: string;
  fromJoinId?: string;
  data?: string;
  reason?: HangoutEndReason;
}

export interface HangoutPerson {
  userId: string;
  joinId: string;
}

export interface ErrorPayload {
  code: string;
  message: string;
  clientMessageId?: string;
}

export interface RealtimeEventMap {
  "connection.ready": ConnectionReadyPayload;
  "message.created": MessageCreatedPayload;
  "message.delivered": MessageDeliveredPayload;
  "message.read": MessageReadPayload;
  "message.deleted": MessageDeletedPayload;
  "conversation.read": ConversationReadPayload;
  "conversation.updated": ConversationUpdatedPayload;
  "presence.updated": PresenceUpdatedPayload;
  "typing.started": TypingPayload;
  "typing.stopped": TypingPayload;
  "reaction.updated": ReactionUpdatedPayload;
  "presence.snapshot": { presence: PresenceUpdatedPayload[] };
  "temp.updated": { conversationId: string; enabled: boolean };
  "chat.notice": { conversationId: string; notice: ChatNotice };
  "look.updated": { conversationId: string; theme: ChatTheme; wallpaper: ChatWallpaper };
  "call.signal": CallSignalPayload;
  "group.updated": { conversationId: string };
  "hangout.signal": HangoutSignalPayload;
  /** In the order they joined. */
  "hangout.updated": { conversationId: string; people: HangoutPerson[] };
}

export type RealtimeEventType = keyof RealtimeEventMap;

export interface InboundPingFrame {
  v: 1;
  id: string;
  type: "ping";
  payload: Record<string, never>;
}

export interface InboundDeliveredFrame {
  v: 1;
  id: string;
  type: "message.delivered";
  payload: {
    conversationId: string;
    messageId: string;
  };
}

export interface InboundReadFrame {
  v: 1;
  id: string;
  type: "message.read";
  payload: {
    conversationId: string;
    messageId: string;
  };
}

export interface InboundSendFrame {
  v: 1;
  id: string;
  type: "message.send";
  payload: {
    conversationId: string;
    clientMessageId: string;
    content: string;
  };
}

export interface InboundPresenceFrame {
  v: 1;
  id: string;
  type: "presence.set";
  payload: { away: boolean };
}

export interface InboundChatFrame {
  v: 1;
  id: string;
  type: "chat.enter" | "chat.leave";
  payload: { conversationId: string };
}

export interface InboundTypingFrame {
  v: 1;
  id: string;
  type: "typing.started" | "typing.stopped";
  payload: {
    conversationId: string;
  };
}

export interface InboundCallFrame {
  v: 1;
  id: string;
  type: "call.signal";
  payload: CallSignal;
}

export interface InboundHangoutFrame {
  v: 1;
  id: string;
  type: "hangout.signal";
  payload: HangoutSignal;
}

export type InboundFrame =
  | InboundHangoutFrame
  | InboundCallFrame
  | InboundPingFrame
  | InboundDeliveredFrame
  | InboundReadFrame
  | InboundSendFrame
  | InboundTypingFrame
  | InboundPresenceFrame
  | InboundChatFrame;
