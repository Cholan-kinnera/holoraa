"use client";

import { useRouter } from "next/navigation";

import { getOrCreateDirectConversationAction } from "@/app/app/messages/actions";
import { useOptionalMessaging } from "@/lib/messaging/MessagingProvider";

/**
 * Opens the direct conversation with a person, creating it (as a message
 * request) if needed. Resolves to an error message, or null once on the way.
 */
export function useStartChat() {
  const router = useRouter();
  const messaging = useOptionalMessaging();
  return async (username: string): Promise<string | null> => {
    try {
      const res = await getOrCreateDirectConversationAction(username);
      if (!res.ok) return res.message;
      await messaging?.refreshConversations();
      router.push(`/app/c/${res.conversation.id}`);
      return null;
    } catch {
      return "Could not open the chat. Try again.";
    }
  };
}
