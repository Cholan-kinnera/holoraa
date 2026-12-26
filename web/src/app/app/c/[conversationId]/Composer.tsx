"use client";

import { useEffect, useId, useRef, useState, type ChangeEvent, type FormEvent, type KeyboardEvent, type MouseEvent, type ReactNode } from "react";

import { Popover } from "@/components/ui/Popover";
import { readDraft, writeDraft } from "@/lib/drafts";
import { validateMessageContent } from "@/lib/messaging/validation";

export const MAX_MESSAGE_LENGTH = 4000;
/** Show the remaining-characters counter from this many characters left. */
const COUNTER_FROM = 500;
/** Cap the auto-growing textarea; it scrolls beyond this. */
const MAX_INPUT_PX = 160;
const EMOJI = ["😀", "😂", "🥹", "😊", "😍", "😘", "😎", "🤔", "😅", "😭", "😡", "🥳", "👍", "👎", "👏", "🙏", "💪", "👋", "❤️", "🔥", "✨", "🎉", "💯", "👀"];

function resize(el: HTMLTextAreaElement) {
  el.style.height = "auto";
  // border-box: scrollHeight excludes the border, so add it back or the
  // field is 2px short and shows a scrollbar on a single line.
  const full = el.scrollHeight + el.offsetHeight - el.clientHeight;
  el.style.height = `${Math.min(full, MAX_INPUT_PX)}px`;
  el.style.overflowY = full > MAX_INPUT_PX ? "auto" : "hidden";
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
  /** A preview of the message being answered. */
  replyingTo?: ReactNode;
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

  function insert(e: MouseEvent<HTMLButtonElement>) {
    const emoji = e.currentTarget.textContent ?? "";
    setPicking(false);
    const el = inputRef.current;
    if (!el) return;
    el.setRangeText(emoji, el.selectionStart, el.selectionEnd, "end");
    el.focus();
    setText(el.value);
    announce(true);
    resize(el);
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

  return (
    <form className="composer thread__composer" onSubmit={handleSubmit}>
      {replyingTo && (
        <div className="composer__reply">
          <span className="composer__reply-text">Replying to: {replyingTo}</span>
          <button type="button" className="link-button" onClick={onCancelReply}>
            Cancel
          </button>
        </div>
      )}
      <label className="sr-only" htmlFor={`${noteId}-input`}>
        Message {peerName}
      </label>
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
          {EMOJI.map((emoji) => (
            <button key={emoji} type="button" onClick={insert}>
              {emoji}
            </button>
          ))}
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
        disabled={disabled}
        placeholder={disabled ? `Can't message ${peerName} yet` : `Message ${peerName}`}
        enterKeyHint="send"
        aria-describedby={note ? noteId : undefined}
        aria-invalid={error ? true : undefined}
      />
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
