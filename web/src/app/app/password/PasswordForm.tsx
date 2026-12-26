"use client";

import Link from "next/link";
import { useActionState } from "react";

import { setPasswordAction, type PasswordFormState } from "@/app/app/actions";
import { PasswordField } from "@/components/ui/PasswordField";

const INITIAL: PasswordFormState = { error: null };

export function PasswordForm({ username, email, askCurrent }: { username: string; email: string; askCurrent: boolean }) {
  const [state, action, saving] = useActionState(setPasswordAction, INITIAL);

  return (
    <form action={action} className="form">
      {/* Off screen, so password managers know which account the password is for. */}
      <input className="sr-only" name="username" autoComplete="username" value={username} readOnly tabIndex={-1} aria-hidden="true" />
      {askCurrent ? <PasswordField label="Current password" name="currentPassword" disabled={saving} /> : null}
      <PasswordField label="New password" name="password" isNew email={email} disabled={saving} />
      {state.error !== null ? (
        <p className="alert" role="alert">
          {state.error}
        </p>
      ) : null}
      {state.reauth || askCurrent ? (
        <Link href="/sign-in?code=reset">{state.reauth ? "Sign in with a code again" : "Forgot your current password?"}</Link>
      ) : null}
      <div className="form__actions">
        <button className="btn btn--primary" type="submit" disabled={saving}>
          {saving ? "Saving…" : "Save password"}
        </button>
      </div>
    </form>
  );
}
