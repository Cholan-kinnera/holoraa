/** Built-in characters. The API accepts exactly these (backend/internal/profile/avatar.go). */
export const CHARACTERS = ["nova", "pip", "mochi", "echo", "juno", "bolt", "fern", "orbit"] as const;

export const characterPath = (name: (typeof CHARACTERS)[number]) => `/avatars/${name}.svg`;

/** Matches the API's limits for an uploaded picture. */
export const AVATAR_SIDE = 256;
export const AVATAR_MAX_BYTES = 256 * 1024;

/** A stable colour class for initials, so people can be told apart in a list. */
export function avatarTone(name: string): string {
  let sum = 0;
  for (const c of name) sum = (sum + c.codePointAt(0)!) % 997;
  return `avatar-tone-${sum % 6}`;
}
