"use client";

import { useState, type FormEvent } from "react";

import { useNotes } from "./Notes";

/** Where I write my note. It says plainly that notes are not encrypted. */
export function NoteEditor({ current, onClose }: { current: string; onClose: () => void }) {
  const { save } = useNotes();
  const [text, setText] = useState(current);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function submit(body: string | null) {
    setBusy(true);
    const res = await save(body);
    setBusy(false);
    if (res.ok) onClose();
    else setError(res.message ?? "Couldn’t save your note.");
  }

  return (
    <form
      className="note-editor"
      aria-label="Your note"
      onSubmit={(e: FormEvent) => {
        e.preventDefault();
        if (text.trim()) void submit(text);
      }}
      onKeyDown={(e) => e.key === "Escape" && onClose()}
    >
      <input
        className="input"
        value={text}
        maxLength={60}
        autoFocus
        aria-label="Note"
        placeholder="What’s up?"
        onChange={(e) => setText(e.target.value)}
      />
      <p className="note-editor__hint">
        Shown for 24 hours to people you chat with. Notes are not end-to-end encrypted.
      </p>
      {error && (
        <p className="alert" role="alert">
          {error}
        </p>
      )}
      <div className="note-editor__actions">
        <button type="submit" className="btn btn--primary btn--sm" disabled={busy || !text.trim()}>
          Share
        </button>
        {current && (
          <button type="button" className="btn btn--ghost btn--sm" disabled={busy} onClick={() => void submit(null)}>
            Delete
          </button>
        )}
        <button type="button" className="btn btn--ghost btn--sm" onClick={onClose}>
          Cancel
        </button>
      </div>
    </form>
  );
}
