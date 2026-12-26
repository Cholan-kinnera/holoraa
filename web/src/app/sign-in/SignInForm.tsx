"use client";

import Link from "next/link";
import { useActionState, useEffect, useId, useState } from "react";

import {
  passwordSignInAction,
  sendCodeAction,
  verifyCodeAction,
  resendCodeAction,
  type ResendCodeState,
  type SendCodeState,
  type VerifyCodeState,
} from "./actions";
import { PasswordField } from "@/components/ui/PasswordField";

const INITIAL_PASSWORD = { identifier: "", error: null };
const INITIAL_SEND: SendCodeState = { challenge: null, error: null };
const INITIAL_VERIFY: VerifyCodeState = { error: null };
const INITIAL_RESEND: ResendCodeState = { challengeId: null, error: null, success: false };

export type SignInMode = "password" | "signup" | "reset";

/**
 * Password sign-in by default. Creating an account and resetting a password go
 * through an emailed six-digit code, with a 60s resend cooldown.
 */
export function SignInForm({ expired, mode = "password" }: { expired: boolean; mode?: SignInMode }) {
  return mode === "password" ? <PasswordStep expired={expired} /> : <CodeFlow mode={mode} />;
}

function PasswordStep({ expired }: { expired: boolean }) {
  const [state, action, pending] = useActionState(passwordSignInAction, INITIAL_PASSWORD);
  const id = useId();
  return (
    <>
      <form action={action} className="form">
        {expired ? (
          <p className="notice" role="status">
            Your session has ended. Sign in again.
          </p>
        ) : null}
        <label className="field">
          <span className="field__label">Username or email</span>
          <input
            className="input"
            name="identifier"
            autoComplete="username"
            autoCapitalize="none"
            spellCheck={false}
            required
            minLength={3}
            maxLength={254}
            defaultValue={state.identifier}
            disabled={pending}
          />
        </label>
        <PasswordField label="Password" name="password" disabled={pending} />
        {state.error !== null ? (
          <p id={`${id}-error`} className="alert" role="alert">
            {state.error}
          </p>
        ) : null}
        <button className="btn btn--primary btn--full" type="submit" disabled={pending}>
          {pending ? (
            <span className="btn__content">
              <span className="spinner" aria-hidden="true" />
              <span>Signing in…</span>
            </span>
          ) : (
            <span>Sign in</span>
          )}
        </button>
      </form>
      <nav className="auth__links" aria-label="Account">
        <Link href="/sign-in?code=signup">Create account</Link>
        <Link href="/sign-in?code=reset">Forgot password?</Link>
      </nav>
      <p className="auth__note">Had an account before passwords? Use “Forgot password?” to set one.</p>
    </>
  );
}

function CodeFlow({ mode }: { mode: "signup" | "reset" }) {
  const [sent, sendAction, sending] = useActionState(sendCodeAction, INITIAL_SEND);
  const [dismissedId, setDismissedId] = useState<string | null>(null);

  const challenge = sent.challenge;
  if (challenge !== null && challenge.challengeId !== dismissedId) {
    return (
      <CodeStep
        key={challenge.challengeId}
        initialChallengeId={challenge.challengeId}
        email={challenge.email}
        onDifferentEmail={() => setDismissedId(challenge.challengeId)}
      />
    );
  }

  return (
    <>
      <p className="auth__note">
        {mode === "signup"
          ? "We email you a six-digit code to check the address is yours."
          : "We email you a six-digit code, then you choose a new password."}
      </p>
      <EmailStep action={sendAction} pending={sending} error={sent.error} defaultEmail={challenge?.email ?? ""} />
      <nav className="auth__links" aria-label="Account">
        <Link href="/sign-in">Back to sign in</Link>
      </nav>
    </>
  );
}

function EmailStep({
  action,
  pending,
  error,
  defaultEmail,
}: {
  action: (payload: FormData) => void;
  pending: boolean;
  error: string | null;
  defaultEmail: string;
}) {
  const id = useId();
  return (
    <form action={action} className="form">
      <label className="field">
        <span className="field__label">Email address</span>
        <input
          className="input"
          name="email"
          type="email"
          autoComplete="email"
          inputMode="email"
          placeholder="name@domain.com"
          required
          maxLength={254}
          defaultValue={defaultEmail}
          aria-invalid={error !== null ? true : undefined}
          aria-describedby={error !== null ? `${id}-error` : undefined}
          disabled={pending}
        />
      </label>
      {error !== null ? (
        <p id={`${id}-error`} className="alert" role="alert">
          {error}
        </p>
      ) : null}
      <button className="btn btn--primary btn--full" type="submit" disabled={pending}>
        {pending ? (
          <span className="btn__content">
            <span className="spinner" aria-hidden="true" />
            <span>Sending code…</span>
          </span>
        ) : (
          <span>Send code</span>
        )}
      </button>
    </form>
  );
}

function CodeStep({
  initialChallengeId,
  email,
  onDifferentEmail,
}: {
  initialChallengeId: string;
  email: string;
  onDifferentEmail: () => void;
}) {
  const [verifyState, verifyAction, verifying] = useActionState(verifyCodeAction, INITIAL_VERIFY);
  const [resendState, resendAction, resending] = useActionState(resendCodeAction, INITIAL_RESEND);
  const [sentAt, setSentAt] = useState<number>(() => Date.now());
  const [now, setNow] = useState<number>(() => Date.now());
  const id = useId();

  // 1-second interval to update time and drive the 60s cooldown ticker
  useEffect(() => {
    const interval = setInterval(() => {
      setNow(Date.now());
    }, 1000);
    return () => clearInterval(interval);
  }, []);

  const elapsed = Math.floor((now - sentAt) / 1000);
  const cooldown = Math.max(0, 60 - elapsed);
  const currentChallengeId = resendState.challengeId ?? initialChallengeId;
  const resendNotice = resendState.success ? "A new six-digit code has been sent to your email." : null;

  return (
    <div className="code-step">
      <form action={verifyAction} className="form">
        <div className="code-step__header">
          <p className="muted">
            We sent a verification code to <strong className="strong-break">{email}</strong>. It expires in 10 minutes.
          </p>
        </div>

        {resendNotice !== null ? (
          <p className="notice notice--success" role="status">
            {resendNotice}
          </p>
        ) : null}

        <input type="hidden" name="challengeId" value={currentChallengeId} />
        <label className="field">
          <span className="field__label">Six-digit code</span>
          <input
            className="input input--code"
            name="code"
            inputMode="numeric"
            autoComplete="one-time-code"
            pattern="[0-9]{6}"
            maxLength={6}
            placeholder="••••••"
            required
            autoFocus
            aria-invalid={verifyState.error !== null ? true : undefined}
            aria-describedby={verifyState.error !== null ? `${id}-error` : undefined}
            disabled={verifying}
          />
        </label>

        {verifyState.error !== null ? (
          <p id={`${id}-error`} className="alert" role="alert">
            {verifyState.error}
          </p>
        ) : null}

        {resendState.error !== null ? (
          <p className="alert" role="alert">
            {resendState.error}
          </p>
        ) : null}

        <button className="btn btn--primary btn--full" type="submit" disabled={verifying}>
          {verifying ? (
            <span className="btn__content">
              <span className="spinner" aria-hidden="true" />
              <span>Checking…</span>
            </span>
          ) : (
            <span>Continue</span>
          )}
        </button>
      </form>

      <div className="code-step__actions">
        <form
          action={async (formData) => {
            setSentAt(Date.now());
            await resendAction(formData);
          }}
          className="form__resend"
        >
          <input type="hidden" name="email" value={email} />
          <button
            type="submit"
            className="btn btn--ghost btn--sm"
            disabled={cooldown > 0 || resending || verifying}
            aria-label={cooldown > 0 ? `Resend code available in ${cooldown} seconds` : "Resend six-digit sign-in code"}
          >
            {resending ? (
              <span className="btn__content">
                <span className="spinner" aria-hidden="true" />
                <span>Resending…</span>
              </span>
            ) : cooldown > 0 ? (
              `Resend code in ${cooldown}s`
            ) : (
              "Resend code"
            )}
          </button>
        </form>

        <button
          className="btn btn--ghost btn--sm"
          type="button"
          onClick={onDifferentEmail}
          disabled={verifying || resending}
        >
          Use a different email
        </button>
      </div>
    </div>
  );
}
