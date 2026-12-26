"use client";

import { signOutHere } from "@/lib/auth/signOutHere";

/** On the profile page, so signing out never depends on the rail fitting on screen. */
export function SignOutButton({ userId }: { userId: string }) {
  return (
    <form action={() => signOutHere(userId)}>
      <button type="submit" className="btn btn--ghost">
        Sign out
      </button>
    </form>
  );
}
