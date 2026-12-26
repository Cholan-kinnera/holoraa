"use client";

import Link from "next/link";
import { useState } from "react";

import { Avatar } from "@/components/ui/Avatar";
import type { User, UserSummary } from "@/lib/auth/flows";

export function ProfileHeader({ user, counts }: { user: User; counts: UserSummary | null }) {
  const [copied, setCopied] = useState(false);
  const name = user.displayName || user.username || "";

  async function share() {
    try {
      await navigator.clipboard.writeText(`@${user.username}`);
      setCopied(true);
    } catch {
      // Clipboard access refused: the username is on screen to copy by hand.
    }
  }

  return (
    <header className="profile-head">
      <Avatar src={user.avatarUrl} alt={name} size="2xl" />
      <div className="profile-head__body">
        <h1 id="profile-title" className="profile-head__name">
          {name}
        </h1>
        <p className="muted">@{user.username}</p>
        {counts?.followersCount !== undefined && (
          <p className="profile-head__counts">
            <span>
              <strong>{counts.followersCount}</strong> followers
            </span>
            <span>
              <strong>{counts.followingCount}</strong> following
            </span>
          </p>
        )}
      </div>
      {user.bio && <p className="profile-head__bio">{user.bio}</p>}
      <div className="profile-head__actions">
        <Link href="/app/settings/account" className="btn btn--ghost btn--sm">
          Edit profile
        </Link>
        <Link href="/app/settings" className="btn btn--ghost btn--sm">
          Settings
        </Link>
        <button type="button" className="btn btn--ghost btn--sm" onClick={() => void share()}>
          {copied ? "Username copied" : "Share profile"}
        </button>
      </div>
    </header>
  );
}
