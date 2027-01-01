"use client";

import { useCallback, useEffect, useState, useSyncExternalStore, type ReactNode } from "react";

import { Search } from "@/components/ui/Icons";
import { SearchOverlay } from "@/components/workspace/SearchOverlay";
import { UserProfileModal } from "@/components/workspace/UserProfileModal";
import type { User, UserSummary } from "@/lib/auth/flows";
import { signOutHere } from "@/lib/auth/signOutHere";
import type { Conversation } from "@/lib/messaging/flows";
import { startPwa } from "@/lib/pwa";

import { AppNav } from "./AppNav";
import { CallProvider } from "./Calls";
import { HangoutProvider } from "./Hangouts";
import { ConversationList } from "./ConversationList";
import { NotesProvider } from "./Notes";
import { OpenProfileContext, OpenSearchContext } from "./OpenProfile";
import { PeopleRow } from "./PeopleRow";
import { ProfileMenu } from "./ProfileMenu";
import { ShellFrame } from "./ShellFrame";
import { MessagingProvider } from "@/lib/messaging/MessagingProvider";

const never = () => () => {};
const onMac = () => /Mac|iPhone|iPad/.test(navigator.platform);

/**
 * The signed-in application shell. Shows conversations in the sidebar and
 * provides user discovery search and profile viewing.
 */
export function AppShell({
  user,
  initialConversations,
  children,
}: {
  user: User;
  /** Server-fetched list; undefined means the client fetches it on mount. */
  initialConversations?: Conversation[];
  children: ReactNode;
}) {
  const shortcut = useSyncExternalStore(never, onMac, () => false) ? "⌘K" : "Ctrl K";
  const [isSearchOpen, setIsSearchOpen] = useState(false);
  const [selectedUser, setSelectedUser] = useState<UserSummary | null>(null);

  // A person opened by name alone, from a chat, a request or a notification.
  const [profileName, setProfileName] = useState<string | null>(null);
  const openProfile = useCallback((username: string) => setProfileName(username), []);

  const openSearch = useCallback(() => setIsSearchOpen(true), []);

  // Service worker and push subscription. A failure leaves the app working as before.
  useEffect(() => {
    startPwa(user.id).catch(() => {});
  }, [user.id]);

  // Global keyboard shortcut: Cmd+K / Ctrl+K opens search
  useEffect(() => {
    function handleKeyDown(e: KeyboardEvent) {
      if ((e.metaKey || e.ctrlKey) && e.key === "k") {
        e.preventDefault();
        setIsSearchOpen(true);
      }
    }
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, []);

  return (
    <MessagingProvider user={user} initialConversations={initialConversations}>
      <NotesProvider>
      <CallProvider userId={user.id}>
      <HangoutProvider userId={user.id}>
      <OpenProfileContext.Provider value={openProfile}>
      <OpenSearchContext.Provider value={openSearch}>
      <ShellFrame
        nav={<AppNav account={<ProfileMenu user={user} signOut={() => signOutHere(user.id)} />} />}
        sidebar={
          <>
            <div className="list-head">
              <button type="button" className="list-head__new" onClick={openSearch} aria-label="New chat">
                +
              </button>
              <p className="list-head__title">
                <span className="list-head__wide">Chats</span>
                <span className="list-head__phone">Holoraa</span>
              </p>
            </div>
            <div className="shell__search-container">
              <button
                type="button"
                onClick={() => setIsSearchOpen(true)}
                className="shell__search-btn"
                aria-label="Find people on Holoraa"
              >
                <div className="flex items-center gap-2 min-w-0">
                  <Search size={14} />
                  <span>Find people...</span>
                </div>
                <kbd className="shell__search-kbd">{shortcut}</kbd>
              </button>
            </div>
            <div className="list-scroll">
              <PeopleRow />
              <ConversationList onStartSearch={openSearch} />
            </div>
          </>
        }
      >
        {children}
      </ShellFrame>
      </OpenSearchContext.Provider>
      </OpenProfileContext.Provider>
      </HangoutProvider>
      </CallProvider>

      <SearchOverlay
        isOpen={isSearchOpen}
        onClose={() => setIsSearchOpen(false)}
        onSelectUser={(u) => setSelectedUser(u)}
      />

      <UserProfileModal
        user={selectedUser}
        isOpen={selectedUser !== null}
        onClose={() => setSelectedUser(null)}
        isCurrentUser={selectedUser?.username === user.username}
      />

      <UserProfileModal
        user={null}
        username={profileName}
        isOpen={profileName !== null}
        onClose={() => setProfileName(null)}
        isCurrentUser={profileName === user.username}
      />
      </NotesProvider>
    </MessagingProvider>
  );
}
