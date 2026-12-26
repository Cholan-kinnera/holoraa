"use client";

import { useId, useState, type FormEvent } from "react";

import { PASSWORD_HINT, validatePassword } from "@/lib/auth/validation";

/** A password input with show/hide. isNew adds the rules for choosing one. */
export function PasswordField({
  label,
  name,
  isNew = false,
  email = "",
  disabled,
}: {
  label: string;
  name: string;
  isNew?: boolean;
  email?: string;
  disabled?: boolean;
}) {
  const [shown, setShown] = useState(false);
  const id = useId();

  function check(event: FormEvent<HTMLInputElement>) {
    const input = event.currentTarget;
    const username = input.form?.elements.namedItem("username");
    const problem = validatePassword(
      input.value,
      email,
      username instanceof HTMLInputElement ? username.value : "",
    );
    input.setCustomValidity(input.value === "" ? "" : (problem ?? ""));
  }

  return (
    <div className="field">
      <label className="field__label" htmlFor={id}>
        {label}
      </label>
      <div className="password-field">
        <input
          id={id}
          className="input"
          name={name}
          type={shown ? "text" : "password"}
          autoComplete={isNew ? "new-password" : "current-password"}
          autoCapitalize="none"
          spellCheck={false}
          required
          minLength={isNew ? 10 : undefined}
          maxLength={128}
          onInput={isNew ? check : undefined}
          aria-describedby={isNew ? `${id}-hint` : undefined}
          disabled={disabled}
        />
        <button
          type="button"
          className="password-field__toggle"
          aria-label={`${shown ? "Hide" : "Show"} ${label.toLowerCase()}`}
          onClick={() => setShown(!shown)}
        >
          {shown ? "Hide" : "Show"}
        </button>
      </div>
      {isNew ? (
        <span id={`${id}-hint`} className="field__hint">
          {PASSWORD_HINT}
        </span>
      ) : null}
    </div>
  );
}
