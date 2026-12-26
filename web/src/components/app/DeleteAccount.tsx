"use client";

import { useActionState, useId, useState } from "react";

import { deleteAccountAction, type DeleteAccountState } from "@/app/app/actions";
import { clearDrafts } from "@/lib/drafts";
import { wipeDevice } from "@/lib/e2e/client";

const INITIAL: DeleteAccountState = { message: null };

/** Permanent account deletion, behind an explicit step and a typed username. */
export function DeleteAccount({ username, userId }: { username: string; userId: string }) {
  const [open, setOpen] = useState(false);
  const [typed, setTyped] = useState("");
  const [state, action, deleting] = useActionState(deleteAccountAction, INITIAL);
  const id = useId();

  return (
    <section className="danger" aria-labelledby={`${id}-title`}>
      <h2 id={`${id}-title`} className="danger__title">
        Delete account
      </h2>
      <p className="muted">
        This permanently deletes your profile, your email address, and every chat and message you are part of, for
        both people. It can&apos;t be undone.
      </p>
      {open ? (
        <form
          action={async (formData) => {
            // The server deletes the device keys with the account; this clears the browser's copy.
            clearDrafts(userId);
            await wipeDevice(userId, false);
            action(formData);
          }}
          className="form danger__form"
        >
          <label className="field">
            <span className="field__label">
              Type <strong>{username}</strong> to confirm
            </span>
            <input
              className="input"
              name="confirmUsername"
              autoComplete="off"
              autoCapitalize="none"
              spellCheck={false}
              value={typed}
              onChange={(e) => setTyped(e.target.value)}
              maxLength={64}
              required
            />
          </label>
          {state.message !== null ? (
            <p className="alert" role="alert">
              {state.message}
            </p>
          ) : null}
          <div className="form__actions">
            <button className="btn btn--ghost" type="button" onClick={() => setOpen(false)} disabled={deleting}>
              Cancel
            </button>
            <button className="btn btn--danger" type="submit" disabled={deleting || typed.trim() !== username}>
              {deleting ? "Deleting…" : "Delete my account"}
            </button>
          </div>
        </form>
      ) : (
        <div className="form__actions">
          <button className="btn btn--danger" type="button" onClick={() => setOpen(true)}>
            Delete account…
          </button>
        </div>
      )}
    </section>
  );
}
