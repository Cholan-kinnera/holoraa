import type { ChatTheme, ChatWallpaper } from "./look";
import type { Conversation, Message } from "./flows";
import type {
  ConversationReadPayload,
  ConversationUpdatedPayload,
  MessageCreatedPayload,
  MessageDeletedPayload,
  MessageDeliveredPayload,
  MessageReadPayload,
  RealtimeConnectionState,
} from "./realtime-types";

export type MessageDeliveryStatus = "sending" | "sent" | "delivered" | "read" | "failed";

export interface UiMessage {
  id: string;
  conversationId: string;
  senderId: string;
  clientMessageId: string;
  content: string;
  sequenceNum: number;
  createdAt: string;
  deliveryStatus: MessageDeliveryStatus;
  isOptimistic?: boolean;
  error?: string;
  /** Deleted when either person leaves the chat. */
  temporary?: boolean;
}

export interface PaginationState {
  oldestCursor?: string;
  newestCursor?: string;
  newestSequence?: number;
  hasMoreOlder: boolean;
  loadingOlder: boolean;
  /** Set when the last older-page fetch failed; cleared on the next attempt. */
  olderError?: string | null;
}

export interface MessagingState {
  currentUserId: string | null;
  /** Messages deleted this session, so a late response can't bring one back. */
  deletedIds?: ReadonlySet<string>;
  conversations: Conversation[];
  conversationsLoading: boolean;
  conversationsError: string | null;
  /** Set when realtime reports a conversation the list does not know; triggers a refetch. */
  conversationsStale: boolean;
  activeConversationId: string | null;
  messages: Record<string, UiMessage[]>;
  messagesLoading: Record<string, boolean>;
  messagesError: Record<string, string | null>;
  pagination: Record<string, PaginationState>;
  connectionState: RealtimeConnectionState;
  connectionError: string | null;
  /**
   * Highest sequence the peer has acknowledged as delivered/read, per conversation. A realtime
   * acknowledgement can arrive before the HTTP send response, while the message is still optimistic
   * and cannot be matched; the confirmation applies this so the status is not lost.
   */
  peerAcks: Record<string, { delivered: number; read: number }>;
}

export const initialPaginationState: PaginationState = {
  hasMoreOlder: false,
  loadingOlder: false,
};

export const initialMessagingState: MessagingState = {
  currentUserId: null,
  conversations: [],
  conversationsLoading: false,
  conversationsError: null,
  conversationsStale: false,
  activeConversationId: null,
  messages: {},
  messagesLoading: {},
  messagesError: {},
  pagination: {},
  connectionState: "IDLE",
  connectionError: null,
  peerAcks: {},
};

/** Compares two ISO timestamps safely for sorting. */
export function compareTimestamps(a?: string | null, b?: string | null): number {
  const timeA = a ? new Date(a).getTime() : 0;
  const timeB = b ? new Date(b).getTime() : 0;
  return timeB - timeA;
}

/** Pinned chats first, then by last message timestamp or updated timestamp. */
export function sortConversationsByRecent(conversations: Conversation[]): Conversation[] {
  return [...conversations].sort((a, b) => {
    const timeA = a.lastMessage?.createdAt ?? a.updatedAt;
    const timeB = b.lastMessage?.createdAt ?? b.updatedAt;
    return Number(!!b.pinned) - Number(!!a.pinned) || compareTimestamps(timeA, timeB);
  });
}

/** The chats the list shows: accepted ones and my own open requests. */
export function chatList(conversations: Conversation[], userId: string | null, unreadOnly = false): Conversation[] {
  return conversations.filter(
    (c) =>
      (c.status === "accepted" || (c.status === "pending" && c.initiatedBy === userId)) &&
      (!unreadOnly || c.unreadCount > 0),
  );
}

/** The tick beside my last message in the list, or null when it is not mine or not sent yet. */
export function lastMessageTick(
  c: Conversation,
  ack: { delivered: number; read: number } | undefined,
  userId: string | null,
): "sent" | "delivered" | "read" | null {
  const m = c.lastMessage;
  if (!m || m.senderId !== userId || m.id.startsWith("opt-")) return null;
  // The message's own times say what the server knew; live events arrive in
  // peerAcks. Not c.lastMessageSequence: that never goes down on delete.
  const seq = m.sequenceNum ?? Infinity;
  if (m.readAt || seq <= (ack?.read ?? 0)) return "read";
  if (m.deliveredAt || seq <= (ack?.delivered ?? 0)) return "delivered";
  return "sent";
}

/** Returns the list with one conversation's unread count set to 0 (same array if nothing changes). */
function clearUnread(conversations: Conversation[], conversationId: string): Conversation[] {
  if (!conversations.some((c) => c.id === conversationId && c.unreadCount > 0)) {
    return conversations;
  }
  return conversations.map((c) => (c.id === conversationId ? { ...c, unreadCount: 0 } : c));
}

// Delivery progress of a confirmed message. Status only moves forward.
const STATUS_RANK: Record<MessageDeliveryStatus, number> = {
  failed: 0,
  sending: 0,
  sent: 1,
  delivered: 2,
  read: 3,
};

/** Returns whichever status is further along; equal ranks keep the incoming one. */
export function furthestStatus(
  existing: MessageDeliveryStatus,
  incoming: MessageDeliveryStatus,
): MessageDeliveryStatus {
  return STATUS_RANK[existing] > STATUS_RANK[incoming] ? existing : incoming;
}

/** Normalizes a server Message into a UiMessage. */
export function toUiMessage(
  msg: Message,
  currentUserId: string | null,
  overrideStatus?: MessageDeliveryStatus,
): UiMessage {
  let deliveryStatus: MessageDeliveryStatus = "sent";
  if (overrideStatus) {
    deliveryStatus = overrideStatus;
  } else if (msg.senderId === currentUserId) {
    if (msg.readAt) {
      deliveryStatus = "read";
    } else if (msg.deliveredAt) {
      deliveryStatus = "delivered";
    } else {
      deliveryStatus = "sent";
    }
  }

  return {
    id: msg.id,
    conversationId: msg.conversationId,
    senderId: msg.senderId,
    clientMessageId: msg.clientMessageId,
    content: msg.content,
    sequenceNum: msg.sequenceNum,
    createdAt: msg.createdAt,
    temporary: msg.temporary,
    deliveryStatus,
    isOptimistic: false,
  };
}

/**
 * Reconciles an incoming or confirmed message into an existing message array.
 * Deduplicates by real messageId and clientMessageId.
 * Preserves chronological order (ascending by sequenceNum, falling back to createdAt).
 */
export function reconcileMessages(
  currentList: UiMessage[] = [],
  incoming: UiMessage,
): UiMessage[] {
  // Check if message with this exact real ID already exists
  const existingByIdIndex = currentList.findIndex(
    (m) => m.id === incoming.id && !m.isOptimistic,
  );
  if (existingByIdIndex !== -1) {
    // Already present: update delivery status if advanced
    const updated = [...currentList];
    const existing = updated[existingByIdIndex];
    if (existing) {
      updated[existingByIdIndex] = {
        ...existing,
        ...incoming,
        // Never downgrade (e.g. a late HTTP confirm must not undo "delivered").
        deliveryStatus: furthestStatus(existing.deliveryStatus, incoming.deliveryStatus),
      };
    }
    return updated;
  }

  // Check if this incoming message matches a pending optimistic message by clientMessageId
  const existingOptimisticIndex = currentList.findIndex(
    (m) => m.clientMessageId === incoming.clientMessageId && m.isOptimistic,
  );

  let updated: UiMessage[];
  if (existingOptimisticIndex !== -1) {
    updated = [...currentList];
    const opt = updated[existingOptimisticIndex];
    if (opt) {
      updated[existingOptimisticIndex] = {
        ...opt,
        ...incoming,
        // A retry is still waiting; only a confirmed message is not.
        isOptimistic: !!incoming.isOptimistic,
        error: undefined,
      };
    }
  } else {
    updated = [...currentList, incoming];
  }

  // Sort ascending by sequenceNum (0 for pending optimistic goes to end), then createdAt
  return updated.sort((a, b) => {
    if (a.sequenceNum > 0 && b.sequenceNum > 0) {
      return a.sequenceNum - b.sequenceNum;
    }
    if (a.sequenceNum > 0 && b.sequenceNum === 0) {
      return -1;
    }
    if (a.sequenceNum === 0 && b.sequenceNum > 0) {
      return 1;
    }
    return new Date(a.createdAt).getTime() - new Date(b.createdAt).getTime();
  });
}

/** Raises (never lowers) the peer's acknowledged sequence of one kind for a conversation. */
function recordPeerAck(
  acks: MessagingState["peerAcks"],
  conversationId: string,
  kind: "delivered" | "read",
  sequenceNum: number,
): MessagingState["peerAcks"] {
  const cur = acks[conversationId] ?? { delivered: 0, read: 0 };
  if (sequenceNum <= cur[kind]) return acks;
  return { ...acks, [conversationId]: { ...cur, [kind]: sequenceNum } };
}

/** Returns the confirmed message with the highest sequence number, or undefined if empty. */
export function highestSequenceMessage<T extends { id: string; sequenceNum: number }>(
  messages: readonly T[],
): T | undefined {
  let best: T | undefined;
  for (const m of messages) {
    if (m.sequenceNum > 0 && (!best || m.sequenceNum > best.sequenceNum)) {
      best = m;
    }
  }
  return best;
}

/**
 * Advances newestCursor/newestSequence only when a newly observed message is
 * contiguous (sequenceNum === current + 1). Out-of-order messages keep
 * newestCursor anchored before the gap so reconnect catch-up still fetches the gap.
 */
function advanceNewestIfContiguous(
  pag: PaginationState | undefined,
  messageId: string,
  sequenceNum: number,
): PaginationState | undefined {
  if (!pag || pag.newestSequence === undefined) {
    return pag;
  }
  if (sequenceNum !== pag.newestSequence + 1) {
    return pag;
  }
  return {
    ...pag,
    newestCursor: messageId,
    newestSequence: sequenceNum,
  };
}

export type MessagingAction =
  | { type: "SET_CURRENT_USER"; userId: string | null }
  | { type: "CONVERSATIONS_LOADING" }
  | { type: "CONVERSATIONS_SUCCESS"; conversations: Conversation[] }
  | { type: "CONVERSATIONS_ERROR"; error: string }
  | { type: "SELECT_CONVERSATION"; conversationId: string | null }
  | { type: "CONVERSATION_MARKED_READ"; conversationId: string }
  | { type: "MESSAGES_LOADING"; conversationId: string }
  | {
      type: "MESSAGES_SUCCESS";
      conversationId: string;
      messages: Message[];
      hasMoreOlder?: boolean;
      oldestCursor?: string;
    }
  | { type: "MESSAGES_ERROR"; conversationId: string; error: string }
  | { type: "OLDER_MESSAGES_LOADING"; conversationId: string }
  | { type: "OLDER_MESSAGES_ERROR"; conversationId: string; error: string }
  | {
      type: "OLDER_MESSAGES_SUCCESS";
      conversationId: string;
      messages: Message[];
      hasMoreOlder: boolean;
      oldestCursor?: string;
    }
  | {
      type: "CATCHUP_MESSAGES_SUCCESS";
      conversationId: string;
      messages: Message[];
    }
  | {
      type: "OPTIMISTIC_MESSAGE_ENQUEUE";
      conversationId: string;
      optimisticMessage: UiMessage;
    }
  | {
      type: "OPTIMISTIC_MESSAGE_CONFIRMED";
      conversationId: string;
      clientMessageId: string;
      confirmedMessage: Message;
    }
  | {
      type: "OPTIMISTIC_MESSAGE_FAILED";
      conversationId: string;
      clientMessageId: string;
      error: string;
    }
  | {
      type: "REALTIME_MESSAGE_CREATED";
      payload: MessageCreatedPayload;
    }
  | {
      type: "REALTIME_MESSAGE_DELIVERED";
      payload: MessageDeliveredPayload;
    }
  | { type: "PREFERENCES_UPDATED"; conversationId: string; pinned?: boolean; muted?: boolean }
  | { type: "TEMP_UPDATED"; conversationId: string; enabled: boolean }
  | { type: "LOOK_UPDATED"; conversationId: string; theme: ChatTheme; wallpaper: ChatWallpaper }
  /** `mine`: what the peer calls me, instead of what I call them. */
  | { type: "NICKNAME_UPDATED"; conversationId: string; nickname: string; mine: boolean }
  /** After a reconnect: temporary messages may have been deleted unseen. */
  | { type: "FORGET_TEMP_CHATS"; conversationIds: string[] }
  | {
      type: "MESSAGE_DELETED";
      payload: MessageDeletedPayload;
    }
  | {
      type: "REALTIME_MESSAGE_READ";
      payload: MessageReadPayload;
    }
  | {
      type: "REALTIME_CONVERSATION_READ";
      payload: ConversationReadPayload;
    }
  | {
      type: "REALTIME_CONVERSATION_UPDATED";
      payload: ConversationUpdatedPayload;
    }
  | {
      type: "REALTIME_CONNECTION_STATE_CHANGED";
      state: RealtimeConnectionState;
      error: string | null;
    };

export function messagingReducer(state: MessagingState, action: MessagingAction): MessagingState {
  let next = reduce(state, action);
  if (action.type === "MESSAGE_DELETED") {
    const { conversationId, messageId } = action.payload;
    next = { ...next, deletedIds: new Set(next.deletedIds).add(messageId) };
    const pag = next.pagination[conversationId];
    if (pag?.oldestCursor === messageId) {
      // Older pages are asked for from a message that still exists.
      const oldest = next.messages[conversationId]?.find((m) => !m.isOptimistic)?.id;
      const updated = { ...pag };
      if (oldest) updated.oldestCursor = oldest;
      else delete updated.oldestCursor;
      next = { ...next, pagination: { ...next.pagination, [conversationId]: updated } };
    }
  }
  const gone = next.deletedIds;
  if (!gone || next.messages === state.messages) return next;
  let messages = next.messages;
  for (const [id, list] of Object.entries(messages)) {
    if (list !== state.messages[id] && list.some((m) => gone.has(m.id))) {
      messages = { ...messages, [id]: list.filter((m) => !gone.has(m.id)) };
    }
  }
  return messages === next.messages ? next : { ...next, messages };
}

function reduce(
  state: MessagingState,
  action: MessagingAction,
): MessagingState {
  switch (action.type) {
    case "SET_CURRENT_USER":
      return { ...state, currentUserId: action.userId };

    case "CONVERSATIONS_LOADING":
      return { ...state, conversationsLoading: true, conversationsError: null };

    case "CONVERSATIONS_SUCCESS":
      return {
        ...state,
        conversationsLoading: false,
        conversationsError: null,
        conversationsStale: false,
        conversations: sortConversationsByRecent(action.conversations),
      };

    case "CONVERSATIONS_ERROR":
      return {
        ...state,
        conversationsLoading: false,
        conversationsError: action.error,
        // Cleared so a failing refetch cannot loop; focus and reconnect retry later.
        conversationsStale: false,
      };

    case "SELECT_CONVERSATION":
      return {
        ...state,
        activeConversationId: action.conversationId,
        conversations: action.conversationId
          ? clearUnread(state.conversations, action.conversationId)
          : state.conversations,
      };

    case "CONVERSATION_MARKED_READ":
      return { ...state, conversations: clearUnread(state.conversations, action.conversationId) };

    case "MESSAGES_LOADING":
      return {
        ...state,
        messagesLoading: { ...state.messagesLoading, [action.conversationId]: true },
        messagesError: { ...state.messagesError, [action.conversationId]: null },
      };

    case "MESSAGES_SUCCESS": {
      const convId = action.conversationId;
      const normalized = action.messages.map((m) => toUiMessage(m, state.currentUserId));
      // Reconcile with any existing messages (realtime or pending optimistic)
      const existing = state.messages[convId] ?? [];

      let merged = existing;
      for (const msg of normalized) {
        merged = reconcileMessages(merged, msg);
      }

      const existingPag = state.pagination[convId];
      const newestFromFetch = highestSequenceMessage(action.messages);
      let newestCursor = existingPag?.newestCursor;
      let newestSequence = existingPag?.newestSequence ?? 0;
      if (newestFromFetch) {
        if (
          existingPag?.newestSequence === newestFromFetch.sequenceNum + 1 &&
          existingPag.newestCursor
        ) {
          newestCursor = existingPag.newestCursor;
          newestSequence = existingPag.newestSequence;
        } else {
          newestCursor = newestFromFetch.id;
          newestSequence = newestFromFetch.sequenceNum;
        }
      }

      const oldest =
        action.oldestCursor ??
        (action.messages.length > 0
          ? action.messages[action.messages.length - 1]?.id
          : undefined);

      return {
        ...state,
        messages: { ...state.messages, [convId]: merged },
        messagesLoading: { ...state.messagesLoading, [convId]: false },
        messagesError: { ...state.messagesError, [convId]: null },
        pagination: {
          ...state.pagination,
          [convId]: {
            oldestCursor: oldest,
            newestCursor,
            newestSequence,
            hasMoreOlder: action.hasMoreOlder ?? false,
            loadingOlder: false,
            olderError: null,
          },
        },
      };
    }

    case "MESSAGES_ERROR":
      return {
        ...state,
        messagesLoading: { ...state.messagesLoading, [action.conversationId]: false },
        messagesError: { ...state.messagesError, [action.conversationId]: action.error },
      };

    case "OLDER_MESSAGES_LOADING": {
      const pag = state.pagination[action.conversationId] ?? initialPaginationState;
      return {
        ...state,
        pagination: {
          ...state.pagination,
          [action.conversationId]: { ...pag, loadingOlder: true, olderError: null },
        },
      };
    }

    case "OLDER_MESSAGES_ERROR": {
      const pag = state.pagination[action.conversationId] ?? initialPaginationState;
      return {
        ...state,
        pagination: {
          ...state.pagination,
          [action.conversationId]: { ...pag, loadingOlder: false, olderError: action.error },
        },
      };
    }

    case "OLDER_MESSAGES_SUCCESS": {
      const convId = action.conversationId;
      const olderNormalized = action.messages.map((m) =>
        toUiMessage(m, state.currentUserId),
      );
      const existing = state.messages[convId] ?? [];

      let merged = existing;
      for (const m of olderNormalized) {
        merged = reconcileMessages(merged, m);
      }

      const existingPag = state.pagination[convId] ?? initialPaginationState;
      return {
        ...state,
        messages: { ...state.messages, [convId]: merged },
        pagination: {
          ...state.pagination,
          [convId]: {
            ...existingPag,
            oldestCursor: action.oldestCursor,
            hasMoreOlder: action.hasMoreOlder,
            loadingOlder: false,
            olderError: null,
          },
        },
      };
    }

    case "CATCHUP_MESSAGES_SUCCESS": {
      const convId = action.conversationId;
      const normalized = action.messages.map((m) =>
        toUiMessage(m, state.currentUserId),
      );
      const existing = state.messages[convId] ?? [];

      let merged = existing;
      for (const m of normalized) {
        merged = reconcileMessages(merged, m);
      }

      const existingPag = state.pagination[convId] ?? initialPaginationState;
      const newestFromFetch = highestSequenceMessage(action.messages);
      let newestCursor = existingPag.newestCursor;
      let newestSequence = existingPag.newestSequence;
      if (newestFromFetch && newestFromFetch.sequenceNum >= (newestSequence ?? 0)) {
        newestCursor = newestFromFetch.id;
        newestSequence = newestFromFetch.sequenceNum;
      }
      if (newestSequence !== undefined) {
        for (const m of merged) {
          if (!m.isOptimistic && m.sequenceNum === newestSequence + 1) {
            newestSequence = m.sequenceNum;
            newestCursor = m.id;
          }
        }
      }

      const oldestCursor =
        existingPag.oldestCursor ?? merged.find((m) => !m.isOptimistic)?.id;

      let conversations = state.conversations;
      if (newestFromFetch) {
        const conv = state.conversations.find((c) => c.id === convId);
        if (conv && newestFromFetch.sequenceNum > conv.lastMessageSequence) {
          const updatedConvs = state.conversations.map((c) =>
            c.id === convId
              ? {
                  ...c,
                  updatedAt: newestFromFetch.createdAt,
                  lastMessageSequence: newestFromFetch.sequenceNum,
                  lastMessage: {
                    id: newestFromFetch.id,
                    senderId: newestFromFetch.senderId,
              clientMessageId: newestFromFetch.clientMessageId,
                    content: newestFromFetch.content,
                    temporary: newestFromFetch.temporary,
                    createdAt: newestFromFetch.createdAt,
                    sequenceNum: newestFromFetch.sequenceNum || undefined,
                    deliveredAt: newestFromFetch.deliveredAt ?? undefined,
                    readAt: newestFromFetch.readAt ?? undefined,
                  },
                }
              : c,
          );
          conversations = sortConversationsByRecent(updatedConvs);
        }
      }

      return {
        ...state,
        messages: { ...state.messages, [convId]: merged },
        conversations,
        pagination: {
          ...state.pagination,
          [convId]: {
            ...existingPag,
            oldestCursor,
            newestCursor,
            newestSequence,
          },
        },
      };
    }

    case "OPTIMISTIC_MESSAGE_ENQUEUE": {
      const convId = action.conversationId;
      const currentMessages = state.messages[convId] ?? [];
      const updatedMessages = reconcileMessages(currentMessages, action.optimisticMessage);

      // Also update conversation's lastMessage snippet
      const updatedConvs = state.conversations.map((c) => {
        if (c.id === convId) {
          return {
            ...c,
            updatedAt: action.optimisticMessage.createdAt,
            lastMessage: {
              id: action.optimisticMessage.id,
              senderId: action.optimisticMessage.senderId,
              clientMessageId: action.optimisticMessage.clientMessageId,
              content: action.optimisticMessage.content,
              temporary: action.optimisticMessage.temporary ?? false,
              createdAt: action.optimisticMessage.createdAt,
              sequenceNum: action.optimisticMessage.sequenceNum || undefined,
            },
          };
        }
        return c;
      });

      return {
        ...state,
        messages: { ...state.messages, [convId]: updatedMessages },
        conversations: sortConversationsByRecent(updatedConvs),
      };
    }

    case "OPTIMISTIC_MESSAGE_CONFIRMED": {
      const convId = action.conversationId;
      const ack = state.peerAcks[convId];
      const seq = action.confirmedMessage.sequenceNum;
      const confirmedUi = toUiMessage(
        action.confirmedMessage,
        state.currentUserId,
        ack && seq <= ack.read ? "read" : ack && seq <= ack.delivered ? "delivered" : "sent",
      );
      const currentMessages = state.messages[convId] ?? [];
      const optimisticId = currentMessages.find(
        (m) => m.isOptimistic && m.clientMessageId === action.clientMessageId,
      )?.id;
      const updatedMessages = reconcileMessages(currentMessages, confirmedUi);

      // Swap the sidebar snippet's temporary "opt-" id for the real one, so later
      // realtime events for this message are recognised as already seen.
      const confirmed = action.confirmedMessage;
      const conversations = optimisticId
        ? state.conversations.map((c) =>
            c.id === convId && c.lastMessage?.id === optimisticId
              ? {
                  ...c,
                  lastMessageSequence: Math.max(c.lastMessageSequence, confirmed.sequenceNum),
                  lastMessage: {
                    id: confirmed.id,
                    senderId: confirmed.senderId,
              clientMessageId: confirmed.clientMessageId,
                    content: confirmed.content,
                    temporary: confirmed.temporary ?? false,
                    createdAt: confirmed.createdAt,
                    sequenceNum: confirmed.sequenceNum || undefined,
                    deliveredAt: confirmed.deliveredAt ?? undefined,
                    readAt: confirmed.readAt ?? undefined,
                  },
                }
              : c,
          )
        : state.conversations;

      const currentPag = state.pagination[convId];
      const nextPag = advanceNewestIfContiguous(
        currentPag,
        confirmed.id,
        confirmed.sequenceNum,
      );

      return {
        ...state,
        messages: { ...state.messages, [convId]: updatedMessages },
        conversations,
        ...(nextPag && nextPag !== currentPag
          ? { pagination: { ...state.pagination, [convId]: nextPag } }
          : {}),
      };
    }

    case "OPTIMISTIC_MESSAGE_FAILED": {
      const convId = action.conversationId;
      const currentMessages = state.messages[convId] ?? [];
      const updatedMessages = currentMessages.map((m) => {
        if (m.clientMessageId === action.clientMessageId) {
          return { ...m, deliveryStatus: "failed" as const, error: action.error };
        }
        return m;
      });

      return {
        ...state,
        messages: { ...state.messages, [convId]: updatedMessages },
      };
    }

    case "REALTIME_MESSAGE_CREATED": {
      const p = action.payload;
      const isSelf = state.currentUserId !== null && p.senderId === state.currentUserId;
      const incomingUi: UiMessage = {
        id: p.messageId,
        conversationId: p.conversationId,
        senderId: p.senderId,
        clientMessageId: p.clientMessageId,
        content: p.content,
      temporary: p.temporary,
        sequenceNum: p.sequenceNum,
        createdAt: p.createdAt,
        deliveryStatus: isSelf ? "sent" : "delivered",
        isOptimistic: false,
      };

      const currentMessages = state.messages[p.conversationId] ?? [];
      const updatedMessages = reconcileMessages(currentMessages, incomingUi);
      const currentPag = state.pagination[p.conversationId];
      const nextPag = advanceNewestIfContiguous(
        currentPag,
        p.messageId,
        p.sequenceNum,
      );
      const paginationUpdate =
        nextPag && nextPag !== currentPag
          ? { pagination: { ...state.pagination, [p.conversationId]: nextPag } }
          : {};

      const conv = state.conversations.find((c) => c.id === p.conversationId);
      if (!conv) {
        // Unknown conversation (e.g. a new request): the provider refetches the list.
        return {
          ...state,
          messages: { ...state.messages, [p.conversationId]: updatedMessages },
          conversationsStale: true,
          ...paginationUpdate,
        };
      }

      // Count it once, only for the peer's messages in a conversation not on screen.
      const alreadySeen =
        conv.lastMessage?.id === p.messageId ||
        currentMessages.some((m) => m.id === p.messageId);
      const countsAsUnread =
        !isSelf && !alreadySeen && state.activeConversationId !== p.conversationId;

      const updatedConvs = state.conversations.map((c) =>
        c.id === p.conversationId
          ? {
              ...c,
              updatedAt: p.createdAt,
              lastMessageSequence: Math.max(c.lastMessageSequence, p.sequenceNum),
              unreadCount: countsAsUnread ? c.unreadCount + 1 : c.unreadCount,
              lastMessage: {
                id: p.messageId,
                senderId: p.senderId,
                clientMessageId: p.clientMessageId,
                content: p.content,
                temporary: p.temporary,
                createdAt: p.createdAt,
                sequenceNum: p.sequenceNum || undefined,
              },
            }
          : c,
      );

      return {
        ...state,
        messages: { ...state.messages, [p.conversationId]: updatedMessages },
        conversations: sortConversationsByRecent(updatedConvs),
        ...paginationUpdate,
      };
    }

    case "REALTIME_MESSAGE_DELIVERED": {
      const { conversationId, messageId, sequenceNum, userId } = action.payload;
      const peerAcks =
        sequenceNum !== undefined && sequenceNum > 0 && userId !== state.currentUserId
          ? recordPeerAck(state.peerAcks, conversationId, "delivered", sequenceNum)
          : state.peerAcks;
      const currentMessages = state.messages[conversationId];
      if (!currentMessages) return { ...state, peerAcks };

      const updated = currentMessages.map((m) => {
        const matchesSingle = m.id === messageId;
        const matchesWatermark =
          sequenceNum !== undefined &&
          sequenceNum > 0 &&
          m.sequenceNum > 0 &&
          m.sequenceNum <= sequenceNum &&
          (!userId || m.senderId !== userId) &&
          (state.currentUserId === null || m.senderId === state.currentUserId);
        if ((matchesSingle || matchesWatermark) && m.deliveryStatus === "sent") {
          return { ...m, deliveryStatus: "delivered" as const };
        }
        return m;
      });

      return {
        ...state,
        peerAcks,
        messages: { ...state.messages, [conversationId]: updated },
      };
    }

    case "PREFERENCES_UPDATED":
      return {
        ...state,
        conversations: sortConversationsByRecent(
          state.conversations.map((c) =>
            c.id === action.conversationId ? { ...c, pinned: action.pinned ?? c.pinned, muted: action.muted ?? c.muted } : c,
          ),
        ),
      };

    case "NICKNAME_UPDATED":
      return {
        ...state,
        conversations: state.conversations.map((c) =>
          c.id === action.conversationId ? { ...c, [action.mine ? "myNickname" : "nickname"]: action.nickname } : c,
        ),
      };

    case "LOOK_UPDATED":
      return {
        ...state,
        conversations: state.conversations.map((c) =>
          c.id === action.conversationId ? { ...c, theme: action.theme, wallpaper: action.wallpaper } : c,
        ),
      };

    case "TEMP_UPDATED":
      return {
        ...state,
        conversations: state.conversations.map((c) =>
          c.id === action.conversationId ? { ...c, tempOn: action.enabled } : c,
        ),
      };

    case "FORGET_TEMP_CHATS": {
      // Keep what hasn't been sent; the rest is loaded again from the server.
      const messages = { ...state.messages };
      const pagination = { ...state.pagination };
      for (const id of action.conversationIds) {
        messages[id] = (messages[id] ?? []).filter((m) => m.isOptimistic);
        delete pagination[id];
      }
      return { ...state, conversationsStale: true, messages, pagination };
    }

    case "MESSAGE_DELETED": {
      // Sent by the server to both people, and applied locally right after the
      // sender's own delete succeeds. The list preview and unread count are
      // refetched, since the deleted message may have been either.
      const { conversationId, messageId } = action.payload;
      const current = state.messages[conversationId];
      const next = current?.filter((m) => m.id !== messageId);
      return {
        ...state,
        conversationsStale: true,
        messages:
          current && next && next.length !== current.length
            ? { ...state.messages, [conversationId]: next }
            : state.messages,
      };
    }

    case "REALTIME_MESSAGE_READ": {
      // The reader is the peer: only messages they received (ours) become "read".
      const { conversationId, sequenceNum, userId: readerId } = action.payload;
      // A group shows who has read, person by person, not ticks.
      if (state.conversations.find((c) => c.id === conversationId)?.group) {
        return {
          ...state,
          conversations: state.conversations.map((c) =>
            c.id === conversationId && c.group
              ? {
                  ...c,
                  group: {
                    ...c.group,
                    people: c.group.people.map((p) =>
                      p.id === readerId
                        ? {
                            ...p,
                            readSequence: Math.max(p.readSequence, sequenceNum),
                            // With nothing known before, say nothing about earlier messages.
                            readBaseline: p.readSequence ? p.readBaseline : (action.payload.fromSequenceNum ?? sequenceNum) - 1,
                          }
                        : p,
                    ),
                  },
                }
              : c,
          ),
        };
      }
      const peerAcks =
        sequenceNum > 0 && readerId !== state.currentUserId
          ? recordPeerAck(state.peerAcks, conversationId, "read", sequenceNum)
          : state.peerAcks;
      const currentMessages = state.messages[conversationId];
      if (!currentMessages) return { ...state, peerAcks };

      const updated = currentMessages.map((m) => {
        if (
          m.senderId !== readerId &&
          m.sequenceNum > 0 &&
          m.sequenceNum <= sequenceNum &&
          (m.deliveryStatus === "sent" || m.deliveryStatus === "delivered")
        ) {
          return { ...m, deliveryStatus: "read" as const };
        }
        return m;
      });

      return {
        ...state,
        peerAcks,
        messages: { ...state.messages, [conversationId]: updated },
      };
    }

    case "REALTIME_CONVERSATION_READ": {
      // The user's own other device read (or replied). Unread only ever goes down here:
      // if it covers every message we know of, clear it; if newer messages exist, or the
      // conversation is unknown, ask the server for the exact count instead of guessing.
      // An older (out-of-order) event never raises a count.
      const { conversationId, sequenceNum } = action.payload;
      const conv = state.conversations.find((c) => c.id === conversationId);
      if (!conv) return { ...state, conversationsStale: true };
      if (conv.unreadCount === 0) return state;
      if (sequenceNum >= conv.lastMessageSequence) {
        return { ...state, conversations: clearUnread(state.conversations, conversationId) };
      }
      return { ...state, conversationsStale: true };
    }

    case "REALTIME_CONVERSATION_UPDATED": {
      const p = action.payload;
      if (!state.conversations.some((c) => c.id === p.conversationId)) {
        return { ...state, conversationsStale: true };
      }
      const updatedConvs = state.conversations.map((c) => {
        if (c.id === p.conversationId) {
          return {
            ...c,
            status: p.status,
            updatedAt: p.updatedAt,
            lastMessage: p.lastMessage ?? c.lastMessage,
          };
        }
        return c;
      });

      return {
        ...state,
        conversations: sortConversationsByRecent(updatedConvs),
      };
    }

    case "REALTIME_CONNECTION_STATE_CHANGED":
      return {
        ...state,
        connectionState: action.state,
        connectionError: action.error,
      };

    default:
      return state;
  }
}
