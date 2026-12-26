import { ViewTransition } from "react";
import { redirect } from "next/navigation";

import { FindPeople } from "@/components/app/FindPeople";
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
      <section className="chat chat--empty" aria-labelledby="chat-title">
        <h1 id="chat-title" className="chat__heading">
          Pick a chat, or start one.
        </h1>
        <p className="muted">Messages are end-to-end encrypted.</p>
        <FindPeople />
      </section>
    </ViewTransition>
  );
}
