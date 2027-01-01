"use client";

import React, {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useReducer,
  useRef,
  useSyncExternalStore,
  type ReactNode,
} from "react";

import {
  KeyChangedError,
  NoPeerDevicesError,
  encryptForConversation,
  forget as forgetDecrypted,
  remember as rememberDecrypted,
  startE2E,
} from "@/lib/e2e/client";
import { lockFile } from "@/lib/e2e/file";
import { groupViews, staleGroup, subscribeGroups, syncGroup } from "@/lib/e2e/groupClient";
import { seedFile } from "@/lib/e2e/openFiles";
import {
  acceptMessageRequestAction,
  declineMessageRequestAction,
  deleteMessageAction,
  getConversationsAction,
  getMessagesAction,
  markConversationDeliveredAction,
  markConversationReadAction,
  createFileAction,
  sendMessageAction,
  setConversationPreferencesAction,
} from "@/app/app/messages/actions";
import type { User } from "@/lib/auth/flows";
import { draftKey, writeDraft, clearOtherDrafts } from "@/lib/drafts";
import type { Conversation, Message } from "./flows";
import {
  generateUuid,
  useRealtimeSocket,
  type UseRealtimeSocketOptions,
} from "./useRealtimeSocket";
import { useMessageAlerts } from "./useMessageAlerts";
import { useChatRoom } from "./useChatRoom";
import { useChatFeel } from "./useChatFeel";
import type { Media } from "./media";
import { encodeFile, encodeReply, type ChatFile } from "./reply";
import {
  highestSequenceMessage,
  initialMessagingState,
  messagingReducer,
  sortConversationsByRecent,
  type MessagingState,
  type UiMessage,
} from "./state";
import type { ChatTheme, ChatWallpaper } from "./look";
import { withCard } from "./groups";

export interface MessagingContextValue extends MessagingState {
  presence: ReturnType<typeof useChatFeel>["presence"];
  typing: ReturnType<typeof useChatFeel>["typing"];
  reactions: ReturnType<typeof useChatFeel>["reactions"];
  loadReactions: ReturnType<typeof useChatFeel>["loadReactions"];
  react: ReturnType<typeof useChatFeel>["react"];
  sendTyping: (conversationId: string, isTyping: boolean) => boolean;
  activeConversation: Conversation | null;
  activeMessages: UiMessage[];
  pendingRequestsCount: number;
  selectConversation: (conversationId: string | null) => void;
  /** Shows a saved look at once; the socket event may be late or lost. */
  applyLook: (conversationId: string, theme: ChatTheme, wallpaper: ChatWallpaper) => void;
  applyNickname: (conversationId: string, nickname: string) => void;
  hydrateConversationMessages: (
    conversationId: string,
    messages: Message[],
    hasMoreOlder?: boolean,
    oldestCursor?: string,
  ) => void;
  loadConversationMessages: (conversationId: string) => Promise<void>;
  loadOlderMessages: (conversationId: string) => Promise<void>;
  sendMessage: (
    conversationId: string,
    content: string | Media,
    replyTo?: string | null,
    /** Temp chat was on when it was written or picked; a photo takes a moment to prepare. */
    showedTemp?: boolean,
  ) => Promise<{ ok: boolean; clientMessageId?: string; error?: string }>;
  retryMessage: (
    conversationId: string,
    clientMessageId: string,
  ) => Promise<void>;
  acceptRequest: (conversationId: string) => Promise<{ ok: boolean; error?: string }>;
  declineRequest: (conversationId: string) => Promise<{ ok: boolean; error?: string }>;
  /** Deletes one of your own messages for everyone. */
  deleteMessage: (conversationId: string, messageId: string) => Promise<{ ok: boolean; error?: string }>;
  markAsRead: (conversationId: string, messageId?: string) => Promise<void>;
  /** Pins or mutes a chat for me only. */
  setPreferences: (
    conversationId: string,
    preferences: { pinned?: boolean; muted?: boolean },
  ) => Promise<{ ok: boolean; error?: string }>;
  refreshConversations: () => Promise<void>;
  reconnectRealtime: () => void;
  /** The socket, for voice calls. */
  subscribe: ReturnType<typeof useRealtimeSocket>["subscribe"];
  sendCall: ReturnType<typeof useRealtimeSocket>["sendCall"];
  sendHangout: ReturnType<typeof useRealtimeSocket>["sendHangout"];
}

const MessagingContext = createContext<MessagingContextValue | null>(null);

/** Minimum gap between focus-triggered conversation refetches. */
const FOCUS_REFETCH_MIN_MS = 15_000;
const CATCHUP_PAGE_LIMIT = 100;
const MAX_CATCHUP_PAGES = 20;

export interface MessagingProviderProps {
  user: User;
  children: ReactNode;
  initialConversations?: Conversation[];
  /** Optional socket configuration for testing or environment overrides. */
  socketOptions?: Partial<UseRealtimeSocketOptions>;
}

export function MessagingProvider({
  user,
  children,
  initialConversations,
  socketOptions,
}: MessagingProviderProps) {
  const [state, dispatch] = useReducer(messagingReducer, {
    ...initialMessagingState,
    currentUserId: user.id,
    conversations: sortConversationsByRecent(initialConversations ?? []),
  });

  // Tracks active mount across React StrictMode double-invocations.
  const isMountedRef = useRef(true);
  useEffect(() => {
    isMountedRef.current = true;
    return () => {
      isMountedRef.current = false;
    };
  }, []);

  // Synchronous high-water cursor cache so queued catch-up passes see pages dispatched
  // before React commits the next render into stateRef.
  const newestCursorHintRef = useRef<Record<string, { id: string; seq: number }>>({});

  // Explicitly acknowledge incoming messages loaded over HTTP (without fabricating read receipts).
  const lastAckedDeliveredSeqRef = useRef<Record<string, number>>({});
  const inFlightAckSeqRef = useRef<Record<string, number>>({});
  const acknowledgeDeliveredMessages = useCallback(
    async (conversationId: string, messages: readonly Message[]): Promise<void> => {
      if (!conversationId || messages.length === 0) return;
      let maxIncomingSeq = 0;
      for (const m of messages) {
        if (m.senderId !== user.id && !m.deliveredAt && m.sequenceNum > maxIncomingSeq) {
          maxIncomingSeq = m.sequenceNum;
        }
      }
      if (maxIncomingSeq <= 0) return;
      const highWater = Math.max(
        lastAckedDeliveredSeqRef.current[conversationId] ?? 0,
        inFlightAckSeqRef.current[conversationId] ?? 0,
      );
      if (maxIncomingSeq <= highWater) {
        return;
      }
      inFlightAckSeqRef.current[conversationId] = maxIncomingSeq;
      try {
        const res = await markConversationDeliveredAction(conversationId, maxIncomingSeq);
        if (res.ok) {
          lastAckedDeliveredSeqRef.current[conversationId] = Math.max(
            lastAckedDeliveredSeqRef.current[conversationId] ?? 0,
            maxIncomingSeq,
          );
        }
      } catch {
        // Non-fatal: the next HTTP load or reconnect retries cleanly.
      } finally {
        if ((inFlightAckSeqRef.current[conversationId] ?? 0) <= maxIncomingSeq) {
          delete inFlightAckSeqRef.current[conversationId];
        }
      }
    },
    [user.id],
  );

  // Latest committed state, for callbacks that must not capture a stale render.
  const stateRef = useRef(state);
  useEffect(() => {
    stateRef.current = state;
  }, [state]);

  // Mark a conversation read up to its newest confirmed message. Reads stateRef so it
  // is stable and never sees an empty list from a stale render. Optimistic messages
  // ("opt-" ids) are skipped: the server does not know them yet.
  const markAsRead = useCallback(async (conversationId: string, messageId?: string) => {
    // Not read until the tab is in front; returning to it marks it.
    if (document.hidden) return;
    const current = stateRef.current;
    const confirmed = (current.messages[conversationId] ?? []).filter((m) => !m.isOptimistic);
    const conv = current.conversations.find((c) => c.id === conversationId);
    const targetMessageId =
      messageId ?? confirmed[confirmed.length - 1]?.id ?? conv?.lastMessage?.id;
    if (!targetMessageId || targetMessageId.startsWith("opt-")) return;
    try {
      const res = await markConversationReadAction(conversationId, targetMessageId);
      if (res.ok) {
        dispatch({ type: "CONVERSATION_MARKED_READ", conversationId });
      }
    } catch {
      // Non-fatal: the server count stays as is and the next refetch shows it.
    }
  }, []);

  // Ensure current user is synced
  useEffect(() => {
    dispatch({ type: "SET_CURRENT_USER", userId: user.id });
    // Create or load this browser's encryption keys and publish the public half.
    startE2E(user.id).catch(() => {
      // Sending reports the problem; reading shows "Encryption isn't ready".
    });
  }, [user.id]);

  // Realtime hook integration
  const realtime = useRealtimeSocket({
    currentUserId: user.id,
    onStateChange: (connState) => {
      dispatch({
        type: "REALTIME_CONNECTION_STATE_CHANGED",
        state: connState,
        error: null,
      });
    },
    onError: (err) => {
      dispatch({
        type: "REALTIME_CONNECTION_STATE_CHANGED",
        state: realtime.state,
        error: err.message,
      });
    },
    ...socketOptions,
  });

  // Keep state.connectionState in sync
  useEffect(() => {
    dispatch({
      type: "REALTIME_CONNECTION_STATE_CHANGED",
      state: realtime.state,
      error: realtime.error,
    });
  }, [realtime.state, realtime.error]);

  const feel = useChatFeel(realtime.subscribe, realtime.sendAway, user.id);
  useEffect(() => clearOtherDrafts(user.id), [user.id]);
  useChatRoom(realtime.subscribe, realtime.sendChat, state.activeConversationId);

  // A draft is never kept while temp chat is on in that chat.
  useEffect(() => {
    for (const c of state.conversations) if (c.tempOn) writeDraft(draftKey(user.id, c.id), "");
  }, [state.conversations, user.id]);

  // Follow each group's member list and open its name and picture.
  const views = useSyncExternalStore(subscribeGroups, groupViews, groupViews);
  const synced = useRef(new Map<string, string>());
  // The list refetch, for event handlers set up before it is defined.
  const refreshRef = useRef<() => Promise<void>>(async () => {});
  useEffect(() => {
    for (const { group } of state.conversations) {
      if (group?.state !== "active") continue;
      const key = JSON.stringify([group.rosterN, group.card?.clientId, group.people.map((p) => [p.id, p.state])]);
      if (synced.current.get(group.id) === key) continue;
      synced.current.set(group.id, key);
      // A failure is tried again when the group changes or something is sent.
      syncGroup(group).catch(() => {});
    }
  }, [state.conversations]);
  const conversations = useMemo(
    () => state.conversations.map((c) => withCard(c, views.get(c.id))),
    [state.conversations, views],
  );
  useMessageAlerts(realtime.subscribe, user.id, state.activeConversationId, conversations);

  // Subscribe to typed realtime events. `subscribe` is stable, so this runs once
  // (depending on the whole `realtime` object re-subscribed on every render).
  const { subscribe } = realtime;
  useEffect(() => {
    const unsubCreated = subscribe("message.created", (payload) => {
      dispatch({ type: "REALTIME_MESSAGE_CREATED", payload });
      // A peer message in the open conversation is read as it arrives.
      if (
        payload.senderId !== user.id &&
        stateRef.current.activeConversationId === payload.conversationId
      ) {
        void markAsRead(payload.conversationId, payload.messageId);
      }
    });

    const unsubDelivered = subscribe("message.delivered", (payload) => {
      dispatch({ type: "REALTIME_MESSAGE_DELIVERED", payload });
    });

    const unsubRead = subscribe("message.read", (payload) => {
      dispatch({ type: "REALTIME_MESSAGE_READ", payload });
    });

    // Own-device read sync: another device of this user read the conversation.
    const unsubReadSync = subscribe("conversation.read", (payload) => {
      dispatch({ type: "REALTIME_CONVERSATION_READ", payload });
    });

    const unsubUpdated = subscribe("conversation.updated", (payload) => {
      dispatch({ type: "REALTIME_CONVERSATION_UPDATED", payload });
    });

    const unsubTemp = subscribe("temp.updated", (payload) => {
      dispatch({ type: "TEMP_UPDATED", ...payload });
    });
    const unsubLook = subscribe("look.updated", (payload) => {
      dispatch({ type: "LOOK_UPDATED", ...payload });
    });
    const unsubNotice = subscribe("chat.notice", ({ conversationId, notice }) => {
      if (notice.kind !== "nickname") return;
      dispatch({ type: "NICKNAME_UPDATED", conversationId, nickname: notice.value, mine: notice.userId !== user.id });
    });
    const unsubGroup = subscribe("group.updated", ({ conversationId }) => {
      staleGroup(conversationId);
      synced.current.delete(conversationId);
      void refreshRef.current();
    });
    const onShown = () => {
      const active = stateRef.current.activeConversationId;
      if (!document.hidden && active) void markAsRead(active);
    };
    document.addEventListener("visibilitychange", onShown);

    const unsubDeleted = subscribe("message.deleted", (payload) => {
      void forgetDecrypted(payload.messageId);
      dispatch({ type: "MESSAGE_DELETED", payload });
    });

    return () => {
      unsubCreated();
      unsubDelivered();
      unsubRead();
      unsubReadSync();
      unsubUpdated();
      unsubDeleted();
      unsubTemp();
      unsubLook();
      unsubNotice();
      unsubGroup();
      document.removeEventListener("visibilitychange", onShown);
    };
  }, [subscribe, markAsRead, user.id]);

  // 1. Fetch conversations. One request at a time; lastFetchRef throttles focus refetches.
  // A request made while one is running queues exactly one follow-up, so an event
  // that arrives mid-fetch is never answered by a list fetched before it.
  const fetchInFlightRef = useRef(false);
  const fetchQueuedRef = useRef(false);
  const lastFetchRef = useRef(0);
  const refreshConversations = useCallback(async function run(): Promise<void> {
    if (fetchInFlightRef.current) {
      fetchQueuedRef.current = true;
      return;
    }
    fetchInFlightRef.current = true;
    lastFetchRef.current = Date.now();
    dispatch({ type: "CONVERSATIONS_LOADING" });
    try {
      const res = await getConversationsAction();
      if (res.ok) {
        dispatch({
          type: "CONVERSATIONS_SUCCESS",
          conversations: res.conversations,
        });
      } else {
        dispatch({ type: "CONVERSATIONS_ERROR", error: res.message });
      }
    } catch {
      dispatch({
        type: "CONVERSATIONS_ERROR",
        error: "Failed to load conversations.",
      });
    } finally {
      fetchInFlightRef.current = false;
      if (fetchQueuedRef.current) {
        fetchQueuedRef.current = false;
        void run();
      }
    }
  }, []);

  useEffect(() => {
    refreshRef.current = refreshConversations;
  }, [refreshConversations]);

  // Fetch on mount only when the server did not hydrate the list. An empty
  // server list is a real answer, not a reason to refetch.
  const initialFetchDoneRef = useRef(false);
  useEffect(() => {
    if (!initialFetchDoneRef.current) {
      initialFetchDoneRef.current = true;
      if (initialConversations === undefined) {
        void refreshConversations();
      } else {
        lastFetchRef.current = Date.now(); // the server fetch counts for the focus throttle
      }
    }
  }, [initialConversations, refreshConversations]);

  // Refetch when realtime mentions a conversation the list does not have.
  useEffect(() => {
    if (state.conversationsStale) {
      void refreshConversations();
    }
  }, [state.conversationsStale, refreshConversations]);

  // Refetch conversations and catch up the open conversation after a reconnect.
  // One catch-up pass runs at a time; overlapping triggers coalesce to one follow-up.
  const catchUpInFlightRef = useRef<string | null>(null);
  const catchUpQueuedRef = useRef<string | null>(null);
  const catchUpConversation = useCallback(async function runCatchUp(
    conversationId: string,
    fromLatest = false,
  ): Promise<void> {
    if (!conversationId) return;
    if (catchUpInFlightRef.current !== null) {
      catchUpQueuedRef.current = conversationId;
      return;
    }

    catchUpInFlightRef.current = conversationId;
    try {
      const pag = stateRef.current.pagination[conversationId];
      const hint = newestCursorHintRef.current[conversationId];
      let after = fromLatest
        ? undefined
        : hint && hint.seq > (pag?.newestSequence ?? -1)
          ? hint.id
          : pag?.newestCursor;

      if (!after) {
        const latest = await getMessagesAction(conversationId, { limit: 50 });
        if (!isMountedRef.current) return;
        if (latest.ok) {
          const newest = highestSequenceMessage(latest.messages);
          if (newest) {
            newestCursorHintRef.current[conversationId] = {
              id: newest.id,
              seq: newest.sequenceNum,
            };
          }
          const oldest =
            latest.messages.length > 0
              ? latest.messages[latest.messages.length - 1]?.id
              : undefined;
          dispatch({
            type: "MESSAGES_SUCCESS",
            conversationId,
            messages: latest.messages,
            hasMoreOlder: latest.hasMore,
            oldestCursor: oldest,
          });
          void acknowledgeDeliveredMessages(conversationId, latest.messages);
        }
        return;
      }

      let didFallback = false;
      const ackBatch: Message[] = [];
      try {
        for (let page = 0; page < MAX_CATCHUP_PAGES; page += 1) {
          if (!isMountedRef.current) return;
          if (page > 0 && stateRef.current.activeConversationId !== conversationId) {
            break;
          }

          const res = await getMessagesAction(conversationId, {
            after,
            limit: CATCHUP_PAGE_LIMIT,
          });
          if (!isMountedRef.current) return;

          if (!res.ok) {
            if (res.invalidCursor && !didFallback) {
              didFallback = true;
              delete newestCursorHintRef.current[conversationId];
              const latest = await getMessagesAction(conversationId, { limit: 50 });
              if (!isMountedRef.current) return;
              if (latest.ok) {
                const newest = highestSequenceMessage(latest.messages);
                if (newest) {
                  newestCursorHintRef.current[conversationId] = {
                    id: newest.id,
                    seq: newest.sequenceNum,
                  };
                }
                const oldest =
                  latest.messages.length > 0
                    ? latest.messages[latest.messages.length - 1]?.id
                    : undefined;
                dispatch({
                  type: "MESSAGES_SUCCESS",
                  conversationId,
                  messages: latest.messages,
                  hasMoreOlder: latest.hasMore,
                  oldestCursor: oldest,
                });
                ackBatch.push(...latest.messages);
              }
            }
            break;
          }

          const fetched = res.messages;
          if (fetched.length === 0) {
            break;
          }

          const newest = highestSequenceMessage(fetched);
          if (newest) {
            const prevHint = newestCursorHintRef.current[conversationId];
            if (!prevHint || newest.sequenceNum > prevHint.seq) {
              newestCursorHintRef.current[conversationId] = {
                id: newest.id,
                seq: newest.sequenceNum,
              };
            }
          }
          dispatch({
            type: "CATCHUP_MESSAGES_SUCCESS",
            conversationId,
            messages: fetched,
          });
          ackBatch.push(...fetched);

          const nextAfter = fetched[fetched.length - 1]?.id;
          if (!res.hasMore || !nextAfter || nextAfter === after) {
            break;
          }
          after = nextAfter;
        }
      } finally {
        if (ackBatch.length > 0 && isMountedRef.current) {
          void acknowledgeDeliveredMessages(conversationId, ackBatch);
        }
      }
    } catch {
      // Transient failures preserve existing history and retry on next reconnect.
    } finally {
      catchUpInFlightRef.current = null;
      const queued = catchUpQueuedRef.current;
      catchUpQueuedRef.current = null;
      if (
        queued &&
        isMountedRef.current &&
        stateRef.current.activeConversationId === queued
      ) {
        void runCatchUp(queued);
      }
    }
  }, [acknowledgeDeliveredMessages]);

  // Everything on screen was deleted, but older history remains: load it.
  const shown = state.activeConversationId;
  const emptied =
    !!shown && state.messages[shown]?.length === 0 && !!state.pagination[shown]?.hasMoreOlder;
  useEffect(() => {
    if (emptied && shown) void catchUpConversation(shown, true);
  }, [emptied, shown, catchUpConversation]);

  const hasConnectedRef = useRef(false);
  const wasInterruptedRef = useRef(false);
  useEffect(() => {
    if (realtime.state === "RECONNECTING" || realtime.state === "DISCONNECTED") {
      wasInterruptedRef.current = true;
      return;
    }
    if (realtime.state !== "CONNECTED") return;

    if (hasConnectedRef.current || wasInterruptedRef.current) {
      wasInterruptedRef.current = false;
      const temp = Object.entries(stateRef.current.messages)
        .filter(([, list]) => list.some((m) => m.temporary))
        .map(([id]) => id);
      if (temp.length > 0) {
        for (const id of temp) delete newestCursorHintRef.current[id];
        dispatch({ type: "FORGET_TEMP_CHATS", conversationIds: temp });
      }
      void refreshConversations();
      const activeId = stateRef.current.activeConversationId;
      if (activeId) {
        // A forgotten chat is loaded from the newest page, not from a cursor.
        void catchUpConversation(activeId, temp.includes(activeId));
      }
    }
    hasConnectedRef.current = true;
  }, [realtime.state, refreshConversations, catchUpConversation]);

  // Refetch when the window regains focus (unread counts read on another device).
  useEffect(() => {
    function onVisible() {
      if (document.visibilityState !== "visible") return;
      if (Date.now() - lastFetchRef.current < FOCUS_REFETCH_MIN_MS) return;
      void refreshConversations();
    }
    window.addEventListener("focus", onVisible);
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      window.removeEventListener("focus", onVisible);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, [refreshConversations]);

  const applyLook = useCallback((conversationId: string, theme: ChatTheme, wallpaper: ChatWallpaper) => {
    dispatch({ type: "LOOK_UPDATED", conversationId, theme, wallpaper });
  }, []);

  const applyNickname = useCallback((conversationId: string, nickname: string) => {
    dispatch({ type: "NICKNAME_UPDATED", conversationId, nickname, mine: false });
  }, []);

  // 2. Select conversation
  const selectConversation = useCallback((conversationId: string | null) => {
    dispatch({ type: "SELECT_CONVERSATION", conversationId });
  }, []);

  // 3. Load initial messages for a conversation
  const loadConversationMessages = useCallback(
    async (conversationId: string) => {
      dispatch({ type: "MESSAGES_LOADING", conversationId });
      try {
        const res = await getMessagesAction(conversationId, { limit: 50 });
        if (res.ok) {
          delete newestCursorHintRef.current[conversationId];
          const messages = res.messages;
          const oldest =
            messages.length > 0
              ? messages[messages.length - 1]?.id
              : undefined;
          dispatch({
            type: "MESSAGES_SUCCESS",
            conversationId,
            messages,
            hasMoreOlder: res.hasMore,
            oldestCursor: oldest,
          });
          void acknowledgeDeliveredMessages(conversationId, messages);
        } else {
          dispatch({
            type: "MESSAGES_ERROR",
            conversationId,
            error: res.message,
          });
        }
      } catch {
        dispatch({
          type: "MESSAGES_ERROR",
          conversationId,
          error: "Failed to load messages.",
        });
      }
    },
    [acknowledgeDeliveredMessages],
  );

  // 3b. Hydrate initial messages from server pre-fetch
  const hydrateConversationMessages = useCallback(
    (
      conversationId: string,
      messages: Message[],
      hasMoreOlder?: boolean,
      oldestCursor?: string,
    ) => {
      delete newestCursorHintRef.current[conversationId];
      dispatch({
        type: "MESSAGES_SUCCESS",
        conversationId,
        messages,
        hasMoreOlder,
        oldestCursor,
      });
      void acknowledgeDeliveredMessages(conversationId, messages);
    },
    [acknowledgeDeliveredMessages],
  );

  // 4. Load older messages (pagination scroll-up). stateRef lags one render behind
  // dispatch, so a ref guards against two fetches started in the same tick.
  const olderInFlightRef = useRef(new Set<string>());
  const loadOlderMessages = useCallback(async (conversationId: string) => {
    const pag = stateRef.current.pagination[conversationId];
    if (
      !pag ||
      !pag.hasMoreOlder ||
      pag.loadingOlder ||
      !pag.oldestCursor ||
      olderInFlightRef.current.has(conversationId)
    ) {
      return;
    }

    olderInFlightRef.current.add(conversationId);
    dispatch({ type: "OLDER_MESSAGES_LOADING", conversationId });
    try {
      const res = await getMessagesAction(conversationId, {
        limit: 50,
        before: pag.oldestCursor,
      });

      if (res.ok) {
        const olderMessages = res.messages;
        const newOldest =
          olderMessages.length > 0
            ? olderMessages[olderMessages.length - 1]?.id
            : pag.oldestCursor;
        dispatch({
          type: "OLDER_MESSAGES_SUCCESS",
          conversationId,
          messages: olderMessages,
          hasMoreOlder: res.hasMore,
          oldestCursor: newOldest,
        });
        void acknowledgeDeliveredMessages(conversationId, olderMessages);
      } else {
        dispatch({ type: "OLDER_MESSAGES_ERROR", conversationId, error: res.message });
      }
    } catch {
      dispatch({
        type: "OLDER_MESSAGES_ERROR",
        conversationId,
        error: "Could not load older messages.",
      });
    } finally {
      olderInFlightRef.current.delete(conversationId);
    }
  }, [acknowledgeDeliveredMessages]);

  // 5. Send message with optimistic dispatch and reconciliation
  // Encrypts in this browser; the server only ever receives the envelope.
  const encryptOrFail = useCallback(
    async (conversationId: string, clientMessageId: string, text: string): Promise<string | null> => {
      try {
        const peer = stateRef.current.conversations.find((c) => c.id === conversationId)?.peer;
        if (!peer) throw new Error("unknown conversation");
        return await encryptForConversation(conversationId, peer.id, clientMessageId, text);
      } catch (err) {
        const chat = stateRef.current.conversations.find((c) => c.id === conversationId);
        const peer = chat?.group ? undefined : chat?.peer;
        const name = peer?.displayName?.trim() || (peer ? `@${peer.username}` : "This person");
        const error =
          err instanceof NoPeerDevicesError
            ? `${name} hasn't opened Holoraa since encryption arrived, so they can't receive messages yet.`
            : err instanceof KeyChangedError
              ? `${name}'s devices changed. Check the safety number under the lock, then retry.`
              : "Couldn't encrypt this message. Check your connection and try again.";
        dispatch({ type: "OPTIMISTIC_MESSAGE_FAILED", conversationId, clientMessageId, error });
        return null;
      }
    },
    [],
  );

  // Encrypted photos and voice notes not sent yet, so a failed one can be retried.
  const unsentFiles = useRef(new Map<string, Uint8Array<ArrayBuffer>>());

  /** Uploads the message's file, if it has one, then sends the message. */
  const deliver = useCallback(
    async (conversationId: string, clientMessageId: string, envelope: string, temporary: boolean | undefined) => {
      const locked = unsentFiles.current.get(clientMessageId);
      if (locked) {
        const link = await createFileAction(conversationId, clientMessageId, locked.length);
        if (!link.ok) {
          // An earlier try may have been sent with only its answer lost. The
          // server then returns that message; it refuses a file it never got.
          const again = await sendMessageAction(conversationId, clientMessageId, envelope, temporary, true);
          if (!again.ok) return link;
          unsentFiles.current.delete(clientMessageId);
          return again;
        }
        const put = await fetch(link.url, { method: "PUT", body: locked, credentials: "omit", referrerPolicy: "no-referrer" });
        if (!put.ok) return { ok: false as const, message: "Couldn’t upload it. Try again." };
      }
      const res = await sendMessageAction(conversationId, clientMessageId, envelope, temporary, !!locked);
      if (res.ok) unsentFiles.current.delete(clientMessageId);
      return res;
    },
    [],
  );

  const sendMessage = useCallback(
    async (conversationId: string, content: string | Media, replyTo: string | null = null, showedTemp?: boolean) => {
      const clientMessageId = generateUuid();
      let trimmed: string;
      if (typeof content === "string") {
        const text = content.trim();
        if (!text) {
          return { ok: false, error: "Message cannot be empty." };
        }
        trimmed = encodeReply(replyTo, text);
      } else {
        const { key, locked } = await lockFile(new Uint8Array(await content.blob.arrayBuffer()));
        unsentFiles.current.set(clientMessageId, locked);
        seedFile(clientMessageId, content.blob);
        trimmed = encodeFile(replyTo, { ...content.about, key } as ChatFile);
      }

      const optimisticId = `opt-${clientMessageId}`;
      const now = new Date().toISOString();

      const optimisticMsg: UiMessage = {
        id: optimisticId,
        conversationId,
        senderId: user.id,
        clientMessageId,
        content: trimmed,
        sequenceNum: 0, // Pending
        createdAt: now,
        deliveryStatus: "sending",
        isOptimistic: true,
        // What the screen showed when it was written; retries keep it.
        temporary: showedTemp ?? !!stateRef.current.conversations.find((c) => c.id === conversationId)?.tempOn,
      };

      dispatch({
        type: "OPTIMISTIC_MESSAGE_ENQUEUE",
        conversationId,
        optimisticMessage: optimisticMsg,
      });

      const envelope = await encryptOrFail(conversationId, clientMessageId, trimmed);
      if (envelope === null) {
        return { ok: false, clientMessageId, error: "Not encrypted, not sent." };
      }
      try {
        const res = await deliver(conversationId, clientMessageId, envelope, optimisticMsg.temporary);
        if (res.ok) {
          await rememberDecrypted(conversationId, res.message.id, clientMessageId, trimmed, res.message.temporary);
          dispatch({
            type: "OPTIMISTIC_MESSAGE_CONFIRMED",
            conversationId,
            clientMessageId,
            confirmedMessage: res.message,
          });
          return { ok: true, clientMessageId };
        } else {
          dispatch({
            type: "OPTIMISTIC_MESSAGE_FAILED",
            conversationId,
            clientMessageId,
            error: res.message,
          });
          return { ok: false, clientMessageId, error: res.message };
        }
      } catch {
        const errorMsg = "Could not send message. Try again.";
        dispatch({
          type: "OPTIMISTIC_MESSAGE_FAILED",
          conversationId,
          clientMessageId,
          error: errorMsg,
        });
        return { ok: false, clientMessageId, error: errorMsg };
      }
    },
    [user.id, encryptOrFail, deliver],
  );

  // 6. Retry a failed optimistic message
  const retryMessage = useCallback(
    async (conversationId: string, clientMessageId: string) => {
      const msgs = stateRef.current.messages[conversationId] ?? [];
      const target = msgs.find(
        (m) => m.clientMessageId === clientMessageId && m.deliveryStatus === "failed",
      );
      if (!target) return;

      // Reset to sending
      const retryingMsg: UiMessage = {
        ...target,
        deliveryStatus: "sending",
        error: undefined,
      };
      dispatch({
        type: "OPTIMISTIC_MESSAGE_ENQUEUE",
        conversationId,
        optimisticMessage: retryingMsg,
      });

      const envelope = await encryptOrFail(conversationId, clientMessageId, target.content);
      if (envelope === null) return;
      try {
        const res = await deliver(conversationId, clientMessageId, envelope, target.temporary);
        if (res.ok) {
          await rememberDecrypted(conversationId, res.message.id, clientMessageId, target.content, res.message.temporary);
          dispatch({
            type: "OPTIMISTIC_MESSAGE_CONFIRMED",
            conversationId,
            clientMessageId,
            confirmedMessage: res.message,
          });
        } else {
          dispatch({
            type: "OPTIMISTIC_MESSAGE_FAILED",
            conversationId,
            clientMessageId,
            error: res.message,
          });
        }
      } catch {
        dispatch({
          type: "OPTIMISTIC_MESSAGE_FAILED",
          conversationId,
          clientMessageId,
          error: "Retry failed. Check your connection.",
        });
      }
    },
    [encryptOrFail, deliver],
  );

  // 7. Accept message request
  const acceptRequest = useCallback(async (conversationId: string) => {
    try {
      const res = await acceptMessageRequestAction(conversationId);
      if (res.ok) {
        dispatch({
          type: "REALTIME_CONVERSATION_UPDATED",
          payload: {
            conversationId,
            status: "accepted",
            updatedAt: new Date().toISOString(),
          },
        });
        return { ok: true };
      }
      return { ok: false, error: res.message };
    } catch {
      return { ok: false, error: "Failed to accept message request." };
    }
  }, []);

  // 8. Decline message request
  const declineRequest = useCallback(async (conversationId: string) => {
    try {
      const res = await declineMessageRequestAction(conversationId);
      if (res.ok) {
        dispatch({
          type: "REALTIME_CONVERSATION_UPDATED",
          payload: {
            conversationId,
            status: "declined",
            updatedAt: new Date().toISOString(),
          },
        });
        return { ok: true };
      }
      return { ok: false, error: res.message };
    } catch {
      return { ok: false, error: "Failed to decline message request." };
    }
  }, []);

  const deleteMessage = useCallback(async (conversationId: string, messageId: string) => {
    try {
      const res = await deleteMessageAction(conversationId, messageId);
      if (res.ok) {
        void forgetDecrypted(messageId);
        dispatch({ type: "MESSAGE_DELETED", payload: { conversationId, messageId } });
        return { ok: true };
      }
      return { ok: false, error: res.message };
    } catch {
      return { ok: false, error: "Couldn't delete this message." };
    }
  }, []);

  const setPreferences = useCallback(
    async (conversationId: string, { pinned, muted }: { pinned?: boolean; muted?: boolean }) => {
      try {
        const res = await setConversationPreferencesAction(conversationId, pinned, muted);
        if (!res.ok) return { ok: false, error: res.message };
        dispatch({ type: "PREFERENCES_UPDATED", conversationId, pinned, muted });
        // A list fetch already in flight may carry the old flags; read once more.
        void refreshConversations();
        return { ok: true };
      } catch {
        return { ok: false, error: "Couldn't save that. Try again." };
      }
    },
    [refreshConversations],
  );

  // Derived states
  const activeConversation = useMemo(() => {
    if (!state.activeConversationId) return null;
    return conversations.find((c) => c.id === state.activeConversationId) ?? null;
  }, [state.activeConversationId, conversations]);

  const activeMessages = useMemo(() => {
    if (!state.activeConversationId) return [];
    return state.messages[state.activeConversationId] ?? [];
  }, [state.activeConversationId, state.messages]);

  const pendingRequestsCount = useMemo(() => {
    return state.conversations.filter(
      (c) => c.status === "pending" && c.initiatedBy !== user.id,
    ).length;
  }, [state.conversations, user.id]);

  const value: MessagingContextValue = useMemo(
    () => ({
      ...state,
      conversations,
      activeConversation,
      activeMessages,
      pendingRequestsCount,
      selectConversation,
      applyLook,
      applyNickname,
      hydrateConversationMessages,
      loadConversationMessages,
      loadOlderMessages,
      sendMessage,
      retryMessage,
      acceptRequest,
      declineRequest,
      deleteMessage,
      markAsRead,
      setPreferences,
      refreshConversations,
      reconnectRealtime: realtime.reconnect,
      sendTyping: realtime.sendTyping,
      subscribe: realtime.subscribe,
      sendCall: realtime.sendCall,
      sendHangout: realtime.sendHangout,
      ...feel,
    }),
    [
      state,
      conversations,
      activeConversation,
      activeMessages,
      pendingRequestsCount,
      selectConversation,
      applyLook,
      applyNickname,
      hydrateConversationMessages,
      loadConversationMessages,
      loadOlderMessages,
      sendMessage,
      retryMessage,
      acceptRequest,
      declineRequest,
      deleteMessage,
      markAsRead,
      setPreferences,
      refreshConversations,
      realtime.reconnect,
      realtime.sendTyping,
      realtime.subscribe,
      realtime.sendCall,
      realtime.sendHangout,
      feel,
    ],
  );

  return (
    <MessagingContext.Provider value={value}>
      {children}
    </MessagingContext.Provider>
  );
}

/** Messaging state when rendered inside a MessagingProvider, otherwise null. */
export function useOptionalMessaging(): MessagingContextValue | null {
  return useContext(MessagingContext);
}

/** Hook to access messaging state and actions. */
export function useMessaging(): MessagingContextValue {
  const context = useContext(MessagingContext);
  if (!context) {
    throw new Error("useMessaging must be used within a MessagingProvider");
  }
  return context;
}
