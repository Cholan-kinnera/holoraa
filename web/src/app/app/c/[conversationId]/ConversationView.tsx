"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";

import { useCalls } from "@/components/app/Calls";
import { HangoutBar, HangoutButton, useHangouts } from "@/components/app/Hangouts";
import { ChatAvatar, GroupDetails, GroupHello, InviteBar } from "@/components/app/Groups";
import { MessageText } from "@/components/app/MessageText";
import { keepMessageAction, getFileConfigAction, setTempChatAction } from "@/app/app/messages/actions";
import { ChatDetails } from "./ChatDetails";
import { useNotes } from "@/components/app/Notes";
import { ReportDialog } from "@/components/app/ReportDialog";
import { playSound } from "@/lib/sounds";
import { groupViews, restartGroup, subscribeGroups } from "@/lib/e2e/groupClient";
import { personName, seenBy, type GroupPerson } from "@/lib/messaging/groups";
import { useOpenProfile } from "@/components/app/OpenProfile";
import { presenceLabel } from "@/lib/messaging/presence";
import type { Media } from "@/lib/messaging/media";
import { targetKey } from "@/lib/messaging/reply";
import type { UiMessage } from "@/lib/messaging/state";
import { Avatar } from "@/components/ui/Avatar";
import { Phone, Video } from "@/components/ui/Icons";
import { draftKey } from "@/lib/drafts";
import type { Conversation, Message } from "@/lib/messaging/flows";
import type { RealtimeConnectionState } from "@/lib/messaging/realtime-types";
import { chatName, ownName } from "@/lib/messaging/look";
import { useChatNotices } from "@/lib/messaging/useChatNotices";
import { useMessaging } from "@/lib/messaging/useMessaging";

import { Composer } from "./Composer";
import { Encryption } from "./Encryption";
import { EncryptionNotice } from "./EncryptionNotice";
import { MessageList } from "./MessageList";
import { ThreadGhosts } from "./ThreadSkeleton";
import { RequestBar } from "./RequestBar";
import { usePullUp } from "./usePullUp";
import { useThreadScroll } from "./useThreadScroll";

const LIVE_LABEL: Record<RealtimeConnectionState, { text: string; tone: "on" | "wait" | "off" }> = {
  CONNECTED: { text: "Live", tone: "on" },
  IDLE: { text: "Connecting…", tone: "wait" },
  ACQUIRING_TICKET: { text: "Connecting…", tone: "wait" },
  CONNECTING: { text: "Connecting…", tone: "wait" },
  RECONNECTING: { text: "Reconnecting…", tone: "wait" },
  DISCONNECTED: { text: "Offline", tone: "off" },
};

export interface ConversationViewProps {
  conversationId: string;
  initialConversation: Conversation;
  initialMessages: Message[];
  /** The server's `hasMore` for the initial page. */
  initialHasMore: boolean;
}

// Asked once per tab; an answer that didn't come is asked for again.
let filesConfig: Promise<boolean> | null = null;

function useFilesOn(): boolean {
  const [on, setOn] = useState(false);
  useEffect(() => {
    let live = true;
    filesConfig ??= getFileConfigAction()
      .then((res) => {
        if (!res.ok) filesConfig = null;
        return res.ok && res.enabled;
      })
      .catch(() => {
        filesConfig = null;
        return false;
      });
    void filesConfig.then((enabled) => live && setOn(enabled));
    return () => {
      live = false;
    };
  }, []);
  return on;
}

/** Under a group's name: how many are in it, and how many are hanging out. */
export function groupLine(people: number, inHangout: number): string {
  const count = `${people} ${people === 1 ? "person" : "people"}`;
  return inHangout > 0 ? `${count}, ${inHangout} in the hangout` : count;
}

/**
 * The open conversation: header, request notices, and the message thread.
 * Connects the URL param to MessagingContext, hydrates the server-fetched
 * first page, and advances the read watermark.
 */
export function ConversationView({
  conversationId,
  initialConversation,
  initialMessages,
  initialHasMore,
}: ConversationViewProps) {
  const {
    selectConversation,
    hydrateConversationMessages,
    loadConversationMessages,
    loadOlderMessages,
    sendMessage,
    retryMessage,
    acceptRequest,
    declineRequest,
    deleteMessage,
    markAsRead,
    activeConversation,
    activeMessages,
    conversations,
    connectionState,
    currentUserId,
    pagination,
    messagesError,
    presence,
    typing,
    reactions,
    loadReactions,
    react,
    sendTyping,
  } = useMessaging();

  const router = useRouter();
  const { notes, answering, answer } = useNotes();
  const filesOn = useFilesOn();
  const [tempBusy, setTempBusy] = useState(false);
  const [notice, setNotice] = useState<{ chat: string; text: string } | null>(null);
  // The chat where a message was just kept.
  const [kept, setKept] = useState<string | null>(null);
  useEffect(() => {
    if (!kept) return;
    const timer = window.setTimeout(() => setKept(null), 3000);
    return () => window.clearTimeout(timer);
  }, [kept]);
  const [reporting, setReporting] = useState<{ chat: string; picked?: string } | null>(null);
  const [replyTo, setReplyTo] = useState<{ chat: string; message: UiMessage } | null>(null);
  // A deleted message can no longer be answered.
  const replying =
    replyTo?.chat === conversationId && activeMessages.some((m) => m.id === replyTo.message.id) ? replyTo.message : null;
  // The conversation whose details panel is open.
  const [detailsFor, setDetailsFor] = useState<string | null>(null);
  // A note being answered. It travels inside the encrypted message.
  // Gone once the note expires or changes.
  const peerNote = notes[initialConversation.peer.id];
  const note = answering && answering.userId === initialConversation.peer.id && answering.body === peerNote && !replying ? peerNote : null;
  // Temp chat deletes what has been read, so a temporary message on screen is
  // marked read however it got there, including after a reconnect.
  const newestTemp = activeMessages.findLast(
    (m) => m.temporary && m.conversationId === conversationId && m.senderId !== currentUserId && !m.isOptimistic,
  )?.id;
  useEffect(() => {
    if (newestTemp) void markAsRead(conversationId, newestTemp);
  }, [conversationId, newestTemp, markAsRead]);
  // The live state: joining must load the history without leaving the chat.
  const shownChat = activeConversation?.id === conversationId ? activeConversation : initialConversation;
  const isInvitation = shownChat.group?.state === "invited";
  useEffect(() => {
    if (!isInvitation) void loadReactions(conversationId);
  }, [conversationId, loadReactions, isInvitation]);
  const chatNotices = useChatNotices(conversationId);
  const openProfile = useOpenProfile();
  const calls = useCalls();
  const hangouts = useHangouts();
  const inHangout = !!hangouts?.mine;
  // The conversation whose encryption panel is open, so it closes on switching chats.
  const [encryptionFor, setEncryptionFor] = useState<string | null>(null);
  const setEncryptionOpen = useCallback(
    (open: boolean) => setEncryptionFor(open ? conversationId : null),
    [conversationId],
  );
  const prevConvIdRef = useRef<string | null>(null);

  // Sync active conversation selection and initial messages
  useEffect(() => {
    selectConversation(conversationId);

    // If messages for this conversation haven't been loaded in state, load or hydrate them
    const loadKey = `${conversationId}:${isInvitation}`;
    if (prevConvIdRef.current !== loadKey) {
      prevConvIdRef.current = loadKey;
      if (initialMessages && initialMessages.length > 0) {
        hydrateConversationMessages(
          conversationId,
          initialMessages,
          initialHasMore,
          initialMessages[initialMessages.length - 1]?.id,
        );
      } else if (!isInvitation) {
        loadConversationMessages(conversationId);
      }
      // Advance read watermark
      if (!isInvitation) markAsRead(conversationId);
    }

    return () => {
      selectConversation(null);
    };
  }, [
    conversationId,
    selectConversation,
    hydrateConversationMessages,
    loadConversationMessages,
    markAsRead,
    initialMessages,
    initialHasMore,
    isInvitation,
  ]);

  const conversation = activeConversation ?? initialConversation;
  const peer = conversation.peer;
  const group = conversation.group;
  const invited = group?.state === "invited";
  // Removed from a group, here or elsewhere: it leaves the list, so leave the chat.
  const listed = conversations.some((c) => c.id === conversationId);
  const listedRef = useRef<string | null>(null);
  useEffect(() => {
    if (listed) listedRef.current = conversationId;
    else if (initialConversation.group && listedRef.current === conversationId) router.replace("/app");
  }, [listed, conversationId, initialConversation.group, router]);
  const views = useSyncExternalStore(subscribeGroups, groupViews, groupViews);
  const view = group ? views.get(group.id) : undefined;
  const [groupReport, setGroupReport] = useState<{ chat: string; person: GroupPerson } | null>(null);
  const senders = useMemo(
    () => (group ? new Map(group.people.map((p) => [p.id, personName(p)])) : undefined),
    [group],
  );
  const faces = useMemo(
    () => (group ? new Map(group.people.map((p) => [p.id, p.avatarUrl])) : undefined),
    [group],
  );
  // Everyone a verified list has named. Unset until the first check is done, and
  // when a failed one left nothing to compare with: the banner says that instead.
  const signed = useMemo(() => (view && !(view.failed && !view.ever && !view.check) ? new Set(view.ever) : undefined), [view]);
  // Under my newest message: who in the group has seen it.
  const lastMine = group ? activeMessages.findLast((m) => m.senderId === currentUserId && m.sequenceNum > 0) : undefined;
  const readers = group && lastMine ? seenBy(group, currentUserId ?? "", lastMine.sequenceNum) : [];
  const seen =
    lastMine && readers.length > 0
      ? { id: lastMine.id, text: `Seen by ${readers.map(personName).join(", ")}` }
      : undefined;
  const peerName = chatName(conversation);
  // The server only knows a group by its people; its real name opens in the browser.
  const isGroup = !!group;
  useEffect(() => {
    if (!isGroup) return;
    const count = document.title.match(/^\(\d+\+?\) /)?.[0] ?? "";
    document.title = `${count}${peerName} · Holoraa`;
  }, [isGroup, peerName]);
  // Pagination exists once this conversation's first page is in state. Until
  // then (including the server render) show a placeholder, so timestamps are
  // only ever formatted in the viewer's own time zone.
  const pag = pagination[conversationId];
  const loaded = pag !== undefined;
  // The first page can hold a message the chat list didn't know about yet, sent
  // while the socket was still connecting. Opening the chat reads that one too.
  const readOnOpen = useRef<string | null>(null);
  useEffect(() => {
    if (!loaded || readOnOpen.current === conversationId) return;
    readOnOpen.current = conversationId;
    const newest = activeMessages.findLast((m) => m.senderId !== currentUserId && !m.isOptimistic);
    if (newest) void markAsRead(conversationId, newest.id);
  }, [loaded, conversationId, activeMessages, currentUserId, markAsRead]);
  const loadError = messagesError[conversationId];
  // Lines from before the oldest loaded message wait until that part is loaded.
  const oldest = pag?.hasMoreOlder ? activeMessages[0]?.createdAt : undefined;
  const shownNotices = useMemo(
    () => (oldest ? chatNotices.filter((n) => Date.parse(n.createdAt) >= Date.parse(oldest)) : chatNotices),
    [chatNotices, oldest],
  );
  const live = LIVE_LABEL[connectionState];

  const iAmRecipient = conversation.initiatedBy !== currentUserId;
  const iHaveSent = activeMessages.some(
    (m) => m.senderId === currentUserId && m.deliveryStatus !== "failed",
  );
  // Mirrors the server's rules, so the composer never offers a send that the
  // API would reject. The server still enforces them.
  const disabledReason =
    conversation.status === "declined"
      ? "This request was declined. No further messages can be sent."
      : conversation.status === "pending" && iAmRecipient
        ? `Accept the request to reply to ${peerName}.`
        : conversation.status === "pending" && iHaveSent
          ? `You can send more once ${peerName} accepts your request.`
          : null;

  const tempOn = !!conversation.tempOn;
  const send = useCallback(
    (content: string | Media) => {
      setReplyTo(null);
      answer(null);
      const full = note && typeof content === "string" ? `↪ “${note}”\n${content}` : content;
      playSound("sent");
      void sendMessage(conversationId, full, replying ? targetKey(replying) : null, tempOn);
    },
    [sendMessage, conversationId, replying, answer, note, tempOn],
  );
  const retry = useCallback(
    (clientMessageId: string) => void retryMessage(conversationId, clientMessageId),
    [retryMessage, conversationId],
  );

  const accept = useCallback(() => acceptRequest(conversationId), [acceptRequest, conversationId]);
  // The list hides declined conversations, so leave for the inbox once declined.
  const decline = useCallback(async () => {
    const res = await declineRequest(conversationId);
    if (res.ok) router.push("/app");
    return res;
  }, [declineRequest, conversationId, router]);

  const loadOlder = useCallback(() => {
    void loadOlderMessages(conversationId);
  }, [loadOlderMessages, conversationId]);
  const newest = shownNotices.at(-1);
  const { scrollRef, sentinelRef, onScroll, atBottom, unseen, jumpToLatest } = useThreadScroll({
    conversationId,
    messages: activeMessages,
    newestNotice: newest ? `${newest.id} ${newest.createdAt}` : null,
    currentUserId,
    canLoadOlder: !!pag && pag.hasMoreOlder && !pag.loadingOlder && !pag.olderError,
    loadOlder,
  });

  const toggleTemp = () => {
    if (tempBusy) return;
    setTempBusy(true);
    setNotice(null);
    void setTempChatAction(conversationId, !conversation.tempOn)
      .catch(() => ({ ok: false as const, message: "Couldn’t change temp chat." }))
      .then((res) => {
        setTempBusy(false);
        if (!res.ok) setNotice({ chat: conversationId, text: res.message });
      });
  };
  const pull = usePullUp(conversation.status === "accepted" && !group, toggleTemp);

  return (
    <section
      className="chat thread"
      aria-labelledby="active-chat-title"
      data-conversation-id={conversationId}
      data-connection-state={connectionState}
      data-chat-theme={conversation.theme ?? "default"}
      data-chat-wallpaper={conversation.wallpaper ?? "default"}
    >
      <header className="thread__header">
        <Link href="/app" className="thread__back" aria-label="Back to chats">
          <svg viewBox="0 0 20 20" width="20" height="20" aria-hidden="true" focusable="false">
            <path d="M12.5 4.5 7 10l5.5 5.5" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
          </svg>
        </Link>
        <button
          type="button"
          className="thread__peer"
          onClick={() => (group ? !invited && setDetailsFor(conversationId) : openProfile(peer.username))}
          title={group ? "Group details" : "View profile"}
        >
          <ChatAvatar chat={shownChat} me={currentUserId ?? undefined} alt={ownName(peer)} size="lg" />
          <span className="thread__who">
            <h1 id="active-chat-title" className="thread__name">
              {peerName}
            </h1>
            <span className="thread__handle" aria-live="polite">
              {typing[conversationId]
                ? "typing…"
                : group
                  ? groupLine(group.people.length, hangouts?.rooms.get(group.id)?.length ?? 0)
                  : (presenceLabel(presence[peer.id]) ?? `@${peer.username}`)}
            </span>
          </span>
          <span className="sr-only">{group ? ", group details" : ", view profile"}</span>
        </button>
        <div className="thread__aside">
          {conversation.status !== "accepted" && (
            <span className={`thread-chip thread-chip--${conversation.status}`}>
              {conversation.status === "pending" ? "Request" : "Declined"}
            </span>
          )}
          {calls?.enabled && !group && conversation.status === "accepted" && (
            <span className="thread__calls">
              <button
                type="button"
                className="thread__call"
                aria-label={`Call ${peerName}`}
                title="Voice call"
                disabled={calls.busy || inHangout}
                onClick={() => calls.start(conversationId, peer.id)}
              >
                <Phone size={18} />
              </button>
              <button
                type="button"
                className="thread__call"
                aria-label={`Video call ${peerName}`}
                title="Video call"
                disabled={calls.busy || inHangout}
                onClick={() => calls.start(conversationId, peer.id, true)}
              >
                <Video size={18} />
              </button>
            </span>
          )}
          {group && !invited && <HangoutButton groupId={group.id} />}
          {!group && (
            <Encryption
              conversationId={conversationId}
              peerId={peer.id}
              peerName={ownName(peer)}
              open={encryptionFor === conversationId}
              onOpenChange={setEncryptionOpen}
            />
          )}
          {live.tone !== "on" && (
            <span className={`live live--${live.tone}`} role="status">
              <span className="live__dot" aria-hidden="true" />
              {live.text}
            </span>
          )}
          {conversation.status !== "declined" && !invited && (
            <div className="thread__more">
              <button
                type="button"
                className={conversation.tempOn ? "thread__more-btn thread__more-btn--temp" : "thread__more-btn"}
                aria-label="Chat details"
                title="Chat details"
                aria-haspopup="dialog"
                onClick={() => setDetailsFor(conversationId)}
              >
                ⋯
              </button>
            </div>
          )}
        </div>
      </header>
      {group && !invited && <HangoutBar group={group} />}

      {detailsFor === conversationId && group && (
        <GroupDetails
          conversation={{ ...conversation, group }}
          onViewProfile={openProfile}
          onReport={(person) => setGroupReport({ chat: conversationId, person })}
          onClose={() => setDetailsFor(null)}
        />
      )}
      {groupReport?.chat === conversationId && (
        <ReportDialog user={groupReport.person} messages={activeMessages} onClose={() => setGroupReport(null)} />
      )}
      {detailsFor === conversationId && !group && (
        <ChatDetails
          conversation={conversation}
          tempBusy={tempBusy}
          onToggleTemp={toggleTemp}
          onViewProfile={() => openProfile(peer.username)}
          onReport={() => setReporting({ chat: conversationId })}
          onClose={() => setDetailsFor(null)}
        />
      )}
      {reporting?.chat === conversationId && (
        <ReportDialog user={peer} messages={activeMessages} picked={reporting.picked} onClose={() => setReporting(null)} />
      )}
      {view?.check && (
        <p className="temp-banner" role="alert">
          {senders?.get(view.check) ?? "An admin"}’s devices changed. Check their security code in the group details to see
          the newest member changes.
          {group && !group.people.some((p) => p.id === view.check && p.id !== currentUserId) && (
            <button type="button" className="link-button" onClick={() => void restartGroup(group).catch(() => {})}>
              Start again from the newest list
            </button>
          )}
        </p>
      )}
      {!view?.check && view?.failed && (
        <p className="temp-banner" role="alert">
          This group’s member list couldn’t be checked, so treat who sent what with care.
        </p>
      )}
      {!view?.check && view && view.waiting.length > 0 && (
        <p className="temp-banner" role="status">
          {view.waiting.map((id) => senders?.get(id) ?? "Someone").join(", ")} has a new device. It won’t get your messages
          until you check the security code in the group details.
        </p>
      )}

      {conversation.tempOn && (
        <p className="temp-banner" role="status">
          Temp chat is on. Once a new message is seen, it’s deleted for both of you when either of you leaves. Unseen
          ones go after 24 hours. Screenshots can’t be prevented.
        </p>
      )}

      <div className="thread__viewport">
      <div className="thread__scroll" ref={scrollRef} onScroll={onScroll} {...pull.handlers}>
        <div className="thread__content">
          {conversation.status === "pending" && !iAmRecipient && (
            <p className="thread__notice" role="status">
              Request sent. You can send one message until {peerName} accepts.
            </p>
          )}

          {invited ? (
            <div className="thread__empty">
              <p>{group!.people.map(personName).join(", ")}</p>
            </div>
          ) : !loaded && loadError ? (
            <div className="thread__empty" role="alert">
              <p>{loadError}</p>
              <button
                type="button"
                className="btn btn--ghost"
                onClick={() => void loadConversationMessages(conversationId)}
              >
                Try again
              </button>
            </div>
          ) : !loaded ? (
            <ThreadGhosts />
          ) : activeMessages.length === 0 && group ? (
            <div className="thread__empty thread__empty--hello">
              <GroupHello
                chat={{ ...shownChat, group }}
                me={currentUserId ?? undefined}
                onWave={() => send("👋")}
                onHangout={hangouts?.enabled && !invited ? () => hangouts.ask(group.id) : undefined}
              />
            </div>
          ) : activeMessages.length === 0 ? (
            <div className="thread__empty thread__empty--hello">
              <ChatAvatar chat={shownChat} me={currentUserId ?? undefined} alt={ownName(peer)} size="2xl" />
              <p className="thread__empty-title">Say hello to {peerName}</p>
              <p>{group ? `${group.people.length} of you are in. Someone has to go first.` : "No messages yet. Your conversation starts here."}</p>
              {!group && <EncryptionNotice onOpen={() => setEncryptionOpen(true)} />}
            </div>
          ) : (
            <>
              <div ref={sentinelRef} className="thread__top">
                {pag.loadingOlder ? (
                  <span className="thread__top-note" role="status">
                    <span className="spinner" aria-hidden="true" />
                    Loading earlier messages…
                  </span>
                ) : pag.olderError ? (
                  <span className="thread__top-note" role="alert">
                    Couldn’t load earlier messages.
                    <button type="button" className="link-button" onClick={loadOlder}>
                      Retry
                    </button>
                  </span>
                ) : !pag.hasMoreOlder ? (
                  <span className="thread__top-note">This is the start of your conversation with {peerName}.</span>
                ) : null}
              </div>
              {!pag.hasMoreOlder && !group && (
                <EncryptionNotice onOpen={() => setEncryptionOpen(true)} />
              )}
              <MessageList
                messages={activeMessages}
                currentUserId={currentUserId}
                onRetry={retry}
                onDelete={(messageId) => deleteMessage(conversationId, messageId)}
                reactions={reactions[conversationId]}
                notices={shownNotices}
                senders={senders}
                faces={faces}
                signed={signed}
                seen={seen}
                peerName={peerName}
                peerOwnName={ownName(peer)}
                onCall={
                  calls?.enabled && !calls.busy && conversation.status === "accepted"
                    ? () => calls.start(conversationId, peer.id)
                    : undefined
                }
                onReport={(message) => {
                  const person = group?.people.find((p) => p.id === message.senderId);
                  if (person) setGroupReport({ chat: conversationId, person });
                  else if (!group) setReporting({ chat: conversationId, picked: message.id });
                }}
                onChangeDetails={!group && conversation.status === "accepted" ? () => setDetailsFor(conversationId) : undefined}
                {...(conversation.status === "accepted"
                  ? {
                      onKeep: group ? undefined : (message: UiMessage) => {
                        setNotice(null);
                        setKept(null);
                        void keepMessageAction(conversationId, message.id)
                          .catch(() => ({ ok: false as const, message: "Couldn’t keep this message." }))
                          .then((res) => {
                            if (res.ok) setKept(conversationId);
                            else setNotice({ chat: conversationId, text: res.message });
                          });
                      },
                      onReply: (message: UiMessage) => setReplyTo({ chat: conversationId, message }),
                      onReact: (message: UiMessage, emoji: string | null) => {
                        setNotice(null);
                        void react(conversationId, peer.id, message, emoji).then((res) => {
                          if (!res.ok) setNotice({ chat: conversationId, text: res.message });
                        });
                      },
                    }
                  : {})}
              />
            </>
          )}
        </div>
      </div>
      {pull.stage && (
        <p className={`pull-hint pull-hint--${pull.stage}`} role="status">
          {pull.stage === "release" ? "Release" : "Pull up"} to turn {conversation.tempOn ? "off" : "on"} temp chat
        </p>
      )}
      {typing[conversationId] && (
        <div className="typing-peek" aria-hidden="true">
          <Avatar src={peer.avatarUrl} alt={ownName(peer)} size="lg" />
          <span className="typing-peek__dots">
            <i />
            <i />
            <i />
          </span>
        </div>
      )}
      <p className={kept === conversationId ? "composer__note kept-note" : "sr-only"} role="status">
        {kept === conversationId ? "Kept" : ""}
      </p>
      {notice?.chat === conversationId && (
        <p className="composer__note composer__note--error" role="alert">
          {notice.text}
        </p>
      )}
      {!atBottom && (
        <button type="button" className="thread__jump" onClick={jumpToLatest}>
          {unseen > 0 ? `${unseen} new message${unseen === 1 ? "" : "s"}` : "Jump to latest"}
          <svg viewBox="0 0 16 16" width="14" height="14" aria-hidden="true" focusable="false">
            <path d="M8 3v10M3.5 8.5 8 13l4.5-4.5" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" />
          </svg>
        </button>
      )}
      </div>
      {invited && <InviteBar group={group!} />}
      {loaded &&
        !invited &&
        (conversation.status === "pending" && iAmRecipient ? (
          <RequestBar peerName={peerName} onAccept={accept} onDecline={decline} />
        ) : (
          <Composer
            key={conversationId}
            peerName={peerName}
            draftKey={currentUserId ? draftKey(currentUserId, conversationId) : undefined}
            temp={!!conversation.tempOn}
            disabledReason={disabledReason}
            onSend={send}
            onMedia={filesOn && conversation.status === "accepted" ? send : undefined}
            replyingTo={
              replying
                ? {
                    name: replying.senderId === currentUserId ? "You" : (senders?.get(replying.senderId) ?? peerName),
                    mine: replying.senderId === currentUserId,
                    body: <MessageText conversationId={conversationId} message={replying} />,
                  }
                : note
                  ? { name: peerName, mine: false, body: `note “${note}”` }
                  : null
            }
            focusOn={replyTo}
            onCancelReply={() => {
              setReplyTo(null);
              answer(null);
            }}
            onTyping={
              conversation.status === "accepted" ? (isTyping) => void sendTyping(conversationId, isTyping) : undefined
            }
          />
        ))}
    </section>
  );
}
