"use client";

import { useEffect, useId, useRef, useState, type ChangeEvent, type FormEvent, type KeyboardEvent, type ReactNode } from "react";

import { EmojiGrid } from "@/components/ui/EmojiGrid";
import { X } from "@/components/ui/Icons";
import { Popover } from "@/components/ui/Popover";
import { readDraft, writeDraft } from "@/lib/drafts";
import { preparePhoto, type Media } from "@/lib/messaging/media";
import { validateMessageContent } from "@/lib/messaging/validation";

import { VoiceRecorder } from "./VoiceRecorder";

export const MAX_MESSAGE_LENGTH = 4000;
/** Show the remaining-characters counter from this many characters left. */
const COUNTER_FROM = 500;
const MAX_PHOTOS = 10;
/** Cap the auto-growing textarea; it scrolls beyond this. */
const MAX_INPUT_PX = 160;

function resize(el: HTMLTextAreaElement) {
  el.style.height = "auto";
  // border-box: scrollHeight excludes the border, so add it back or the
  // field is 2px short and shows a scrollbar on a single line.
  const full = el.scrollHeight + el.offsetHeight - el.clientHeight;
  el.style.height = `${Math.min(full, MAX_INPUT_PX)}px`;
  el.style.overflowY = full > MAX_INPUT_PX ? "auto" : "hidden";
}

export interface Replying {
  /** Whose message it is, as shown in this chat. */
  name: string;
  mine: boolean;
  body: ReactNode;
}

/** As long as the closing motion in globals.css (reply-out). */
const REPLY_OUT_MS = 180;

/** The message being answered, on top of the box. Stays for a moment after it is dropped, to close smoothly. */
function ReplyBar({ replying, onCancel }: { replying: Replying | null; onCancel: () => void }) {
  const [shown, setShown] = useState(replying);
  if (replying && replying !== shown) setShown(replying);
  const closing = !replying && !!shown;
  useEffect(() => {
    if (!closing) return;
    const id = window.setTimeout(() => setShown(null), REPLY_OUT_MS);
    return () => window.clearTimeout(id);
  }, [closing]);
  if (!shown) return null;
  return (
    <div className={closing ? "composer__reply composer__reply--closing" : "composer__reply"} inert={closing}>
      <div className="composer__reply-clip">
        <div className={shown.mine ? "quote quote--me" : "quote"}>
          <span className="quote__name">
            <span className="sr-only">Replying to </span>
            {shown.name}
          </span>
          <span className="quote__text">{shown.body}</span>
          <button type="button" className="composer__reply-close" aria-label="Cancel reply" title="Cancel reply" onClick={onCancel}>
            <X size={18} />
          </button>
        </div>
      </div>
    </div>
  );
}

/**
 * Message composer. Enter sends on devices with a fine pointer (desktop);
 * Shift+Enter, and Enter on touch devices, insert a newline. Enter never
 * sends while an input method is composing text.
 *
 * Sending is optimistic: the text clears at once and the message appears in
 * the thread; a failure shows there with a retry, so the text is not restored.
 */
export function Composer({
  peerName,
  disabledReason,
  onSend,
  onMedia,
  replyingTo = null,
  onCancelReply,
  onTyping,
  focusOn,
  draftKey,
  temp = false,
}: {
  peerName: string;
  /** Why sending is not possible right now, or null when it is. */
  disabledReason: string | null;
  onSend: (content: string) => void;
  /** Sends a photo or voice note; absent when they are not available. */
  onMedia?: (media: Media) => void;
  /** A preview of the message being answered. */
  replyingTo?: Replying | null;
  onCancelReply?: () => void;
  onTyping?: (isTyping: boolean) => void;
  /** The box takes the cursor each time this changes to something. */
  focusOn?: object | null;
  /** Where unsent text is kept on this device. */
  draftKey?: string;
  /** Temp chat is on: nothing typed is stored. */
  temp?: boolean;
}) {
  // When "typing" was last announced, or 0 when the peer thinks I'm not.
  const announced = useRef(0);
  function announce(typing: boolean) {
    if (typing && Date.now() - announced.current > 3000) {
      announced.current = Date.now();
      onTyping?.(true);
    } else if (!typing && announced.current) {
      announced.current = 0;
      onTyping?.(false);
    }
  }
  const [text, setText] = useState(() => (draftKey ? readDraft(draftKey) : ""));
  const [picking, setPicking] = useState(false);
  const [recording, setRecording] = useState(false);
  const [preparing, setPreparing] = useState(false);
  const photoRef = useRef<HTMLInputElement>(null);
  const [error, setError] = useState<string | null>(null);
  const inputRef = useRef<HTMLTextAreaElement>(null);
  const noteId = useId();

  useEffect(() => {
    if (focusOn) inputRef.current?.focus({ preventScroll: true });
  }, [focusOn]);

  // Saves as I type; sending empties the box, which removes it. Text typed in
  // temp chat is never stored, even if temp chat is switched off under it.
  const typedInTemp = useRef(false);
  useEffect(() => {
    if (!text) typedInTemp.current = false;
    else if (temp) typedInTemp.current = true;
    if (draftKey) writeDraft(draftKey, typedInTemp.current ? "" : text);
  }, [draftKey, temp, text]);

  // A restored draft may need more than one line.
  useEffect(() => {
    if (inputRef.current?.value) resize(inputRef.current);
  }, []);

  const disabled = disabledReason !== null;
  const remaining = MAX_MESSAGE_LENGTH - text.trim().length;
  const canSend = !disabled && text.trim().length > 0 && remaining >= 0;

  function handleChange(e: ChangeEvent<HTMLTextAreaElement>) {
    setText(e.target.value);
    announce(e.target.value.trim().length > 0);
    if (error) setError(null);
    resize(e.target);
  }

  function insert(emoji: string) {
    setPicking(false);
    const el = inputRef.current;
    if (!el) return;
    el.setRangeText(emoji, el.selectionStart, el.selectionEnd, "end");
    el.focus();
    setText(el.value);
    announce(true);
    resize(el);
  }

  async function sendPhotos(picked: File[]) {
    if (!onMedia || preparing || picked.length === 0) return;
    setPreparing(true);
    setError(picked.length > MAX_PHOTOS ? `Only the first ${MAX_PHOTOS} photos were sent.` : null);
    for (const file of picked.slice(0, MAX_PHOTOS)) {
      try {
        onMedia(await preparePhoto(file));
      } catch (err) {
        setError(err instanceof Error ? err.message : "Couldn’t prepare that photo. Try again.");
      }
    }
    setPreparing(false);
  }

  function submit() {
    if (disabled) return;
    const problem = validateMessageContent(text);
    if (problem) {
      // Empty input is simply ignored; other problems are explained.
      if (text.trim().length > 0) setError(problem);
      return;
    }
    announce(false);
    onSend(text);
    setText("");
    setError(null);
    const el = inputRef.current;
    if (el) {
      el.value = "";
      resize(el);
      el.focus();
    }
  }

  function handleKeyDown(e: KeyboardEvent<HTMLTextAreaElement>) {
    if (e.key !== "Enter" || e.shiftKey || e.altKey || e.ctrlKey || e.metaKey) return;
    if (e.nativeEvent.isComposing || e.keyCode === 229) return; // IME composition
    if (window.matchMedia?.("(pointer: coarse)").matches) return; // touch: newline
    e.preventDefault();
    submit();
  }

  function handleSubmit(e: FormEvent) {
    e.preventDefault();
    submit();
  }

  const note = error ?? disabledReason;

  if (recording && onMedia && !disabled) {
    return (
      <VoiceRecorder
        onSend={onMedia}
        onDone={(problem) => {
          setRecording(false);
          setError(problem ?? null);
        }}
      />
    );
  }

  return (
    <form className="composer thread__composer" onSubmit={handleSubmit}>
      <ReplyBar
        replying={replyingTo}
        onCancel={() => {
          onCancelReply?.();
          inputRef.current?.focus({ preventScroll: true });
        }}
      />
      <label className="sr-only" htmlFor={`${noteId}-input`}>
        Message {peerName}
      </label>
      {!disabled && onMedia && (
        <>
          <button
            type="button"
            className="composer__tool"
            aria-label="Send photos"
            title="Send photos"
            disabled={preparing}
            onClick={() => photoRef.current?.click()}
          >
            <svg viewBox="0 0 20 20" width="20" height="20" aria-hidden="true" focusable="false">
              <path
                d="M4.5 3.750h11A1.75 1.75 0 0 1 17.25 5.500v9a1.75 1.75 0 0 1-1.75 1.750h-11A1.75 1.75 0 0 1 2.75 14.500v-9A1.75 1.75 0 0 1 4.5 3.750ZM3 13.500l3.7-3.700a1 1 0 0 1 1.4 0l5.9 6M11.5 13l1.7-1.700a1 1 0 0 1 1.4 0L17 13.600M12.75 7.500v.01"
                fill="none"
                stroke="currentColor"
                strokeWidth="1.5"
                strokeLinecap="round"
                strokeLinejoin="round"
              />
            </svg>
          </button>
          <input
            ref={photoRef}
            type="file"
            accept="image/*"
            multiple
            hidden
            onChange={(e) => {
              const picked = [...(e.target.files ?? [])];
              e.target.value = ""; // the same photo can be picked again
              void sendPhotos(picked);
            }}
          />
        </>
      )}
      {!disabled && (
        <button
          type="button"
          className="composer__emoji"
          aria-label="Add emoji"
          title="Add emoji"
          aria-expanded={picking}
          onClick={() => setPicking(!picking)}
        >
          ☺
        </button>
      )}
      {picking && (
        <Popover label="Emoji" className="composer__emoji-grid" onClose={() => setPicking(false)}>
          <EmojiGrid onPick={insert} />
        </Popover>
      )}
      <textarea
        id={`${noteId}-input`}
        ref={inputRef}
        className="textarea composer__input"
        rows={1}
        value={text}
        onChange={handleChange}
        onKeyDown={handleKeyDown}
        onPaste={(e) => {
          const photos = [...e.clipboardData.files].filter((f) => f.type.startsWith("image/"));
          if (!onMedia || photos.length === 0 || e.clipboardData.types.includes("text/plain")) return;
          e.preventDefault();
          void sendPhotos(photos);
        }}
        disabled={disabled}
        placeholder={disabled ? `Can't message ${peerName} yet` : `Message ${peerName}`}
        enterKeyHint="send"
        aria-describedby={note ? noteId : undefined}
        aria-invalid={error ? true : undefined}
      />
      {onMedia && !disabled && !text.trim() ? (
        <button
          type="button"
          className="btn btn--primary composer__send"
          aria-label="Record a voice note"
          title="Record a voice note"
          onClick={() => {
            setError(null);
            setRecording(true);
          }}
        >
          <svg viewBox="0 0 20 20" width="20" height="20" aria-hidden="true" focusable="false">
            <path
              d="M10 2.750a2.5 2.5 0 0 1 2.5 2.500v4a2.5 2.5 0 0 1-5 0v-4A2.5 2.5 0 0 1 10 2.750ZM4.75 9.250a5.25 5.25 0 0 0 10.5 0M10 14.500v2.75"
              fill="none"
              stroke="currentColor"
              strokeWidth="1.6"
              strokeLinecap="round"
              strokeLinejoin="round"
            />
          </svg>
        </button>
      ) : (
      <button
        type="submit"
        className="btn btn--primary composer__send"
        disabled={!canSend}
        aria-label="Send message"
        title="Send"
      >
        <svg viewBox="0 0 20 20" width="18" height="18" aria-hidden="true" focusable="false">
          <path
            d="M3.4 9.2 16.1 3.6c.6-.3 1.2.3.9.9l-5.6 12.7c-.3.6-1.1.6-1.3-.1l-1.4-4.6-4.6-1.4c-.7-.2-.7-1-.1-1.3Z"
            fill="currentColor"
          />
        </svg>
      </button>
      )}
      {remaining <= COUNTER_FROM && !disabled && (
        <p className={remaining < 0 ? "composer__count composer__count--over" : "composer__count"} aria-live="polite">
          {remaining < 0 ? `${-remaining} over the limit` : `${remaining} left`}
        </p>
      )}
      {note && (
        <p id={noteId} className={error ? "composer__note composer__note--error" : "composer__note"} role={error ? "alert" : undefined}>
          {note}
        </p>
      )}
    </form>
  );
}
