"use client";

import Link from "next/link";
import React, { useEffect, useRef, useState } from "react";
import { followUserAction, getPublicProfileAction, unfollowUserAction } from "@/app/app/actions";
import { blockUserAction, unblockUserAction } from "@/app/app/messages/actions";
import type { PublicProfile, UserSummary } from "@/lib/auth/flows";
import { useOptionalMessaging } from "@/lib/messaging/MessagingProvider";
import { Avatar } from "../ui/Avatar";
import { FollowButton } from "../ui/FollowButton";
import { useNotes } from "../app/Notes";
import { ReportDialog } from "../app/ReportDialog";
import { useStartChat } from "../app/useStartChat";
import { X } from "../ui/Icons";
import { ProfileModalSkeleton } from "../ui/Skeleton";

export interface UserProfileModalProps {
  user: UserSummary | PublicProfile | null;
  username?: string | null;
  isOpen: boolean;
  onClose: () => void;
  onToggleFollow?: (username: string, nextState: boolean) => Promise<void> | void;
  isCurrentUser?: boolean;
}

export function UserProfileModal(props: UserProfileModalProps) {
  if (!props.isOpen) return null;
  const key = props.user?.username ?? props.username ?? "profile";
  return <UserProfileModalContent key={key} {...props} />;
}

function UserProfileModalContent({
  user: initialUser,
  username,
  onClose,
  onToggleFollow,
  isCurrentUser = false,
}: UserProfileModalProps) {
  const modalRef = useRef<HTMLDivElement>(null);
  const [profile, setProfile] = useState<UserSummary | PublicProfile | null>(initialUser ?? null);
  const [isLoading, setIsLoading] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  // Follow state tracking with optimistic updates
  const [isFollowing, setIsFollowing] = useState<boolean>(() => {
    if (initialUser && "isFollowing" in initialUser) {
      return Boolean(initialUser.isFollowing);
    }
    return false;
  });
  const [isPending, setIsPending] = useState(false);
  const startChat = useStartChat();
  const messaging = useOptionalMessaging();
  const { notes, reload: reloadNotes } = useNotes();
  const [opening, setOpening] = useState(false);
  const [blockStep, setBlockStep] = useState<"idle" | "confirm" | "blocked">("idle");

  // "closed" gives focus back to the button that opened it.
  const [reporting, setReporting] = useState<"no" | "open" | "closed">("no");

  // Fetch full profile if opened with a username without full initial user
  const targetUsername = username ?? initialUser?.username;
  useEffect(() => {
    const uname = targetUsername;
    if (!uname || initialUser) return;

    let isMounted = true;
    async function load() {
      setIsLoading(true);
      setErrorMessage(null);
      try {
        const res = await getPublicProfileAction(uname!);
        if (!isMounted) return;
        if (res.ok) {
          setProfile(res.profile);
          setIsFollowing(res.profile.isFollowing);
        } else {
          setErrorMessage(res.message);
        }
      } catch {
        if (isMounted) setErrorMessage("Failed to load profile.");
      } finally {
        if (isMounted) setIsLoading(false);
      }
    }

    load();
    return () => {
      isMounted = false;
    };
  }, [targetUsername, initialUser]);

  // Outside click and Escape key dismissal
  useEffect(() => {
    if (reporting === "open") return; // the report has its own ways out
    function handlePointerDown(e: PointerEvent) {
      if (
        modalRef.current &&
        (e.target === null || !(e.target instanceof Node) || !modalRef.current.contains(e.target))
      ) {
        onClose();
      }
    }

    function handleKeyDown(e: KeyboardEvent) {
      if (e.key === "Escape") {
        onClose();
      }
    }

    window.addEventListener("pointerdown", handlePointerDown);
    window.addEventListener("keydown", handleKeyDown);
    return () => {
      window.removeEventListener("pointerdown", handlePointerDown);
      window.removeEventListener("keydown", handleKeyDown);
    };
  }, [onClose, reporting]);

  async function handleFollowToggle() {
    if (!targetUsername || isPending) return;

    const previousFollowing = isFollowing;
    const nextState = !previousFollowing;

    // Optimistic UI update
    setIsFollowing(nextState);
    setIsPending(true);
    setErrorMessage(null);

    try {
      if (onToggleFollow) {
        await onToggleFollow(targetUsername, nextState);
      } else {
        const res = nextState
          ? await followUserAction(targetUsername)
          : await unfollowUserAction(targetUsername);
        if (!res.ok) {
          // Revert optimistic update on failure
          setIsFollowing(previousFollowing);
          setErrorMessage(res.message);
        }
      }
    } catch {
      setIsFollowing(previousFollowing);
      setErrorMessage("Action failed. Try again.");
    } finally {
      setIsPending(false);
    }
  }

  async function handleMessage() {
    if (!targetUsername || opening) return;
    setOpening(true);
    setErrorMessage(null);
    const failed = await startChat(targetUsername);
    setOpening(false);
    if (failed) setErrorMessage(failed);
    else onClose();
  }

  async function handleBlock(block: boolean) {
    if (!targetUsername || isPending) return;
    setIsPending(true);
    setErrorMessage(null);
    try {
      const res = block ? await blockUserAction(targetUsername) : await unblockUserAction(targetUsername);
      if (!res.ok) {
        setErrorMessage(res.message);
        return;
      }
      setBlockStep(block ? "blocked" : "idle");
      await messaging?.refreshConversations();
      await reloadNotes();
    } catch {
      setErrorMessage("Action failed. Try again.");
    } finally {
      setIsPending(false);
    }
  }

  const name = profile?.displayName ?? profile?.username ?? targetUsername ?? "User";
  const handle = profile?.username ?? targetUsername ?? "";
  const bio = profile?.bio ?? null;
  const avatarUrl = profile?.avatarUrl ?? null;
  // Only from what this person already sees elsewhere: my chats, notes and who is online.
  const note = profile && blockStep !== "blocked" ? notes[profile.id] : undefined;
  const online = Boolean(profile && blockStep !== "blocked" && messaging?.presence[profile.id]?.online);
  const chat = messaging?.conversations.find((c) => c.peer.id === profile?.id && c.status === "accepted");

  if (reporting === "open" && profile) {
    return (
      <ReportDialog
        user={{ id: profile.id, username: profile.username }}
        onBlocked={() => setBlockStep("blocked")}
        onClose={() => setReporting("closed")}
      />
    );
  }

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="profile-modal-name"
      className="fixed inset-0 z-50 bg-black/75 backdrop-blur-sm flex items-center justify-center p-4"
    >
      <div
        ref={modalRef}
        className="w-full max-w-md rounded-[28px] bg-oled-sidebar hairline-border p-6 shadow-2xl space-y-5 animate-in fade-in zoom-in-95 duration-200"
      >
        {isLoading && !profile ? (
          <ProfileModalSkeleton />
        ) : (
          <>
            {/* Header: Avatar, Name, Handle, Close Button */}
            <div className="flex items-start justify-between">
              <div className="flex items-center gap-3.5 min-w-0">
                <Avatar src={avatarUrl} alt={name} size="2xl" />
                <div className="min-w-0">
                  <h3 id="profile-modal-name" className="font-semibold text-base text-white truncate">
                    {name}
                  </h3>
                  {handle && <p className="text-xs text-ink-secondary truncate">@{handle}</p>}
                  {online && <p className="profile-card__online">Online</p>}
                </div>
              </div>
              <button
                type="button"
                onClick={onClose}
                className="p-3 -m-2 text-ink-secondary hover:text-white"
                aria-label="Close profile modal"
              >
                <X size={16} />
              </button>
            </div>

            {note && <p className="profile-card__note">“{note}”</p>}

            {/* Bio */}
            {bio ? (
              <p className="text-xs text-neutral-200 leading-relaxed break-words">{bio}</p>
            ) : (
              <p className="text-xs text-ink-muted italic">No bio written yet.</p>
            )}

            {chat && !isCurrentUser && blockStep !== "blocked" && (
              <Link href={`/app/c/${chat.id}/holorie`} className="link-button" onClick={onClose}>
                Moments you keep together
              </Link>
            )}

            {/* Error Notice */}
            {errorMessage && (
              <p className="text-xs text-red-400" role="alert">
                {errorMessage}
              </p>
            )}

            {/* Actions: Message, Follow, Block */}
            {!isCurrentUser && blockStep !== "blocked" && (
              <div className="profile-actions">
                <button type="button" className="btn btn--primary" onClick={handleMessage} disabled={opening || isLoading}>
                  {opening ? "Opening…" : "Message"}
                </button>
                <FollowButton
                  isFollowing={isFollowing}
                  onToggle={handleFollowToggle}
                  disabled={isPending || isLoading}
                  size="md"
                />
                {blockStep === "idle" && (
                  <button type="button" className="btn btn--ghost profile-actions__block" onClick={() => setBlockStep("confirm")}>
                    Block
                  </button>
                )}
                {blockStep === "idle" && profile && (
                  <button type="button" className="btn btn--ghost profile-actions__block" autoFocus={reporting === "closed"} onClick={() => setReporting("open")}>
                    Report
                  </button>
                )}
              </div>
            )}

            {!isCurrentUser && blockStep === "confirm" && (
              <div className="profile-confirm" role="alertdialog" aria-labelledby="block-confirm-text">
                <p id="block-confirm-text">
                  Block @{handle}? They won&apos;t be able to message you, and you won&apos;t see their requests.
                </p>
                <div className="profile-actions">
                  <button type="button" className="btn btn--ghost" onClick={() => setBlockStep("idle")} disabled={isPending}>
                    Cancel
                  </button>
                  <button type="button" className="btn btn--danger" onClick={() => handleBlock(true)} disabled={isPending}>
                    {isPending ? "Blocking…" : "Block"}
                  </button>
                </div>
              </div>
            )}

            {!isCurrentUser && blockStep === "blocked" && (
              <div className="profile-confirm" role="status">
                <p>@{handle} is blocked.</p>
                <button type="button" className="btn btn--ghost" onClick={() => handleBlock(false)} disabled={isPending}>
                  Unblock
                </button>
              </div>
            )}
          </>
        )}
      </div>
    </div>
  );
}
