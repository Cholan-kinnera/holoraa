import { ViewTransition } from "react";
import { redirect } from "next/navigation";

import { getSession } from "@/lib/auth/server";
import { validateUuid } from "@/lib/messaging/validation";

export const dynamic = "force-dynamic";

export const metadata = {
  title: "Conversations",
};

/**
 * The conversation area index page. When no conversation is selected,
 * displays an empty state. If a ?c= query parameter is supplied, redirects
 * to the canonical /app/c/[conversationId] route.
 */
export default async function ConversationPage({
  searchParams,
}: {
  searchParams?: Promise<{ c?: string }>;
}) {
  const session = await getSession();
  if (session.state !== "signed-in") {
    redirect("/sign-in");
  }
  if (!session.user.profileComplete) {
    redirect("/app/profile?setup=1");
  }

  if (searchParams) {
    const resolvedParams = await searchParams;
    if (resolvedParams?.c) {
      const uuidError = validateUuid(resolvedParams.c, "conversation ID");
      if (!uuidError) {
        redirect(`/app/c/${resolvedParams.c}`);
      }
    }
  }

  return (
    <ViewTransition enter="vt-in" default="none">
      <section className="chat" aria-labelledby="chat-title">
        <header className="chat__header">
          <h1 id="chat-title" className="chat__title">
            No conversation selected
          </h1>
        </header>
        <div className="chat__body">
          <h2 className="chat__heading">
            Pick a chat, or find someone to message.
          </h2>
          <p className="muted">
            Your conversations are in the sidebar. Search by name or username to
            start a new one.
          </p>
        </div>
      </section>
    </ViewTransition>
  );
}
