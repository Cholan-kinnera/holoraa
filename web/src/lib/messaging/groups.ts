// Groups as the chat screens see them: a conversation with no single peer,
// carrying the server's group with it. Names and pictures are added in the
// browser, from the encrypted card.

import type { components } from "@/lib/api/schema";

import type { Conversation } from "./flows";

export type Group = components["schemas"]["Group"];
export type GroupPerson = components["schemas"]["GroupPerson"];

export const personName = (p: { displayName: string | null; username: string }) => p.displayName?.trim() || `@${p.username}`;

/** What a group is called before its card is opened: the other people in it. */
export function fallbackName(group: Group, me: string): string {
  const names = group.people.filter((p) => p.id !== me).map(personName);
  return names.length > 3 ? `${names.slice(0, 3).join(", ")} and ${names.length - 3} more` : names.join(", ") || "Group";
}

export function groupConversation(group: Group, me: string): Conversation {
  return {
    id: group.id,
    status: "accepted",
    initiatedBy: me,
    peer: { id: "", username: "", displayName: fallbackName(group, me), bio: "", avatarUrl: null },
    group,
    lastMessageSequence: group.lastMessageSequence,
    lastMessage: group.lastMessage,
    unreadCount: group.unreadCount,
    pinned: group.pinned,
    muted: group.muted,
    tempOn: false,
    createdAt: group.createdAt,
    updatedAt: group.updatedAt,
  } as Conversation;
}

/** The conversation with the name and picture this browser decrypted. */
export function withCard(c: Conversation, card: { name: string; picture: string } | undefined): Conversation {
  if (!c.group || (!card?.name && !card?.picture)) return c;
  return {
    ...c,
    peer: {
      ...c.peer,
      displayName: card.name || c.peer.displayName,
      avatarUrl: card.picture ? `data:image/jpeg;base64,${card.picture}` : null,
    },
  };
}

/** Who has read up to my message, among the others. */
export function seenBy(group: Group, me: string, sequence: number): GroupPerson[] {
  return group.people.filter(
    (p) => p.id !== me && p.state === "active" && p.readSequence >= sequence && sequence > p.readBaseline,
  );
}
