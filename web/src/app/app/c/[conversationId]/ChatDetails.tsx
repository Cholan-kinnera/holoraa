"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState, type FormEvent } from "react";

import { blockUserAction, setNicknameAction } from "@/app/app/messages/actions";
import { ChatPreferenceItems } from "@/components/app/ChatPreferenceItems";
import { useNotes } from "@/components/app/Notes";
import { Avatar } from "@/components/ui/Avatar";
import type { Conversation } from "@/lib/messaging/flows";
import { chatName, NICKNAME_MAX, ownName } from "@/lib/messaging/look";
import { useMessaging } from "@/lib/messaging/useMessaging";

import { ChatLook } from "./ChatLook";

/** Everything about one chat in one place. A side panel, or a sheet on a phone. */
export function ChatDetails({
  conversation: c,
  tempBusy,
  onToggleTemp,
  onViewProfile,
  onReport,
  onClose,
}: {
  conversation: Conversation;
  tempBusy: boolean;
  onToggleTemp: () => void;
  onViewProfile: () => void;
  onReport: () => void;
  onClose: () => void;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => ref.current?.showModal(), []);
  // close() gives focus back to the button that opened this, then calls onClose.
  const close = () => ref.current?.close();
  // Only a press that starts and ends on the backdrop closes it, not a text
  // selection dragged off the panel.
  const pressedBackdrop = useRef(false);
  const accepted = c.status === "accepted";

  return (
    <dialog
      ref={ref}
      className="chat-details"
      aria-labelledby="chat-details-title"
      onClose={onClose}
      onPointerDown={(e) => {
        pressedBackdrop.current = e.target === ref.current;
      }}
      onClick={(e) => {
        if (pressedBackdrop.current && e.target === ref.current) close();
      }}
    >
      <div className="chat-details__body">
        <header>
          <h2 id="chat-details-title">Chat details</h2>
          <button type="button" className="btn btn--ghost" onClick={close}>
            Done
          </button>
        </header>
        <button
          type="button"
          className="chat-details__peer"
          onClick={() => {
            close();
            onViewProfile();
          }}
        >
          <Avatar src={c.peer.avatarUrl} alt={ownName(c.peer)} size="lg" />
          <span>
            <strong>{ownName(c.peer)}</strong>
            <span className="muted">View @{c.peer.username}</span>
          </span>
        </button>
        {accepted && (
          <>
            <Nickname conversation={c} />
            <ChatLook conversationId={c.id} theme={c.theme ?? "default"} wallpaper={c.wallpaper ?? "default"} />
          </>
        )}
        <div className="chat-details__actions">
          {accepted && (
            <>
              <button
                type="button"
                disabled={tempBusy}
                onClick={() => {
                  close();
                  onToggleTemp();
                }}
              >
                {c.tempOn ? "Turn temp chat off" : "Turn temp chat on"}
              </button>
              <Link href={`/app/c/${c.id}/holorie`}>Our Holorie</Link>
            </>
          )}
          <ChatPreferenceItems conversation={c} onDone={close} />
          <button
            type="button"
            className="chat-details__danger"
            onClick={() => {
              close();
              onReport();
            }}
          >
            Report
          </button>
          <Block conversation={c} onDone={close} />
        </div>
      </div>
    </dialog>
  );
}

function Nickname({ conversation: c }: { conversation: Conversation }) {
  const { applyNickname } = useMessaging();
  const router = useRouter();
  const [value, setValue] = useState(c.nickname ?? "");
  const [state, setState] = useState<{ busy?: boolean; error?: string; saved?: boolean }>({});
  const next = value.trim();

  const save = async (e: FormEvent) => {
    e.preventDefault();
    setState({ busy: true });
    const res = await setNicknameAction(c.id, next).catch(() => ({ ok: false as const, message: "Couldn’t save the nickname." }));
    if (res.ok) {
      applyNickname(c.id, next);
      router.refresh(); // the tab title comes from the server
    }
    setState(res.ok ? { saved: true } : { error: res.message });
  };

  return (
    <form className="chat-details__nickname" onSubmit={(e) => void save(e)}>
      <label htmlFor="nickname">Nickname for {ownName(c.peer)}</label>
      <div>
        <input
          id="nickname"
          value={value}
          maxLength={NICKNAME_MAX}
          autoComplete="off"
          aria-describedby="nickname-note"
          onChange={(e) => {
            setValue(e.target.value);
            setState({});
          }}
        />
        <button type="submit" className="btn btn--primary" disabled={state.busy || next === (c.nickname ?? "")}>
          Save
        </button>
      </div>
      <p id="nickname-note" className="muted">
        You both see it, in this chat only. Leave it empty to remove it.
        {c.myNickname && ` ${chatName(c)} calls you ${c.myNickname}.`}
      </p>
      {state.error ? (
        <p className="chat-look__error" role="alert">
          {state.error}
        </p>
      ) : (
        <p className="sr-only" role="status">
          {state.saved ? "Nickname saved" : ""}
        </p>
      )}
    </form>
  );
}

function Block({ conversation: c, onDone }: { conversation: Conversation; onDone: () => void }) {
  const { refreshConversations } = useMessaging();
  const { reload: reloadNotes } = useNotes();
  const [asking, setAsking] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  if (!asking) {
    return (
      <button type="button" className="chat-details__danger" onClick={() => setAsking(true)}>
        Block
      </button>
    );
  }
  const block = async () => {
    setBusy(true);
    const res = await blockUserAction(c.peer.username).catch(() => ({ ok: false as const, message: "Couldn’t block. Try again." }));
    setBusy(false);
    if (!res.ok) {
      setError(res.message);
      return;
    }
    await Promise.all([refreshConversations(), reloadNotes()]);
    onDone();
  };
  return (
    <div className="chat-details__confirm" role="group" aria-label="Confirm block">
      <p>Block @{c.peer.username}? They won&apos;t be able to message you, and you won&apos;t see their requests.</p>
      {error && (
        <p className="chat-look__error" role="alert">
          {error}
        </p>
      )}
      <button type="button" className="btn btn--ghost" autoFocus disabled={busy} onClick={() => setAsking(false)}>
        Cancel
      </button>
      <button type="button" className="btn btn--danger" disabled={busy} onClick={() => void block()}>
        {busy ? "Blocking…" : "Block"}
      </button>
    </div>
  );
}
