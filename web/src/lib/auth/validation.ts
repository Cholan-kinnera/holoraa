/**
 * Input checks for forms. These only give quick feedback before a request is
 * sent. The API validates every field again and is the authority; nothing here
 * replaces that.
 */

const EMAIL_SHAPE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const CODE = /^[0-9]{6}$/;
const USERNAME = /^[A-Za-z][A-Za-z0-9_]{2,31}$/;
const CONTROL_CHARACTER = /[\u0000-\u001f\u007f]/;

export function validateEmail(raw: string): string | null {
  const email = raw.trim();
  if (email.length < 3 || email.length > 254 || !EMAIL_SHAPE.test(email)) {
    return "Enter an email address, such as name@example.com.";
  }
  return null;
}

export function validateCode(raw: string): string | null {
  return CODE.test(raw.trim()) ? null : "Enter the six-digit code from the email.";
}

export function validateUsername(raw: string): string | null {
  return USERNAME.test(raw.trim())
    ? null
    : "Use 3 to 32 characters: a letter first, then letters, digits, or underscores.";
}

export function validateDisplayName(raw: string): string | null {
  const name = raw.trim();
  if (name.length < 1 || name.length > 50 || CONTROL_CHARACTER.test(name)) {
    return "Enter a display name of up to 50 characters.";
  }
  return null;
}

export function validateBio(raw: string): string | null {
  const bio = raw.trim();
  if (bio.length > 160 || CONTROL_CHARACTER.test(bio)) {
    return "Keep the bio to 160 characters or fewer.";
  }
  return null;
}

export const PASSWORD_HINT = "10 to 128 characters, not your username or email.";

export function validateIdentifier(raw: string): string | null {
  const identifier = raw.trim();
  return identifier.length < 3 || identifier.length > 254 ? "Enter your username or email." : null;
}

/** A new password. Passwords are never trimmed; forbidden holds the username and email. */
export function validatePassword(password: string, ...forbidden: string[]): string | null {
  const length = [...password].length;
  const lower = password.toLowerCase();
  if (length < 10 || length > 128 || forbidden.some((value) => value.toLowerCase() === lower)) {
    return `Use a password of ${PASSWORD_HINT}`;
  }
  return null;
}
