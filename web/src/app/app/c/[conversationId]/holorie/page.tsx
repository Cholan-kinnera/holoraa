import type { Metadata } from "next";
import { redirect } from "next/navigation";

import { getConversationAction } from "@/app/app/messages/actions";
import { getSession } from "@/lib/auth/server";
import { chatName } from "@/lib/messaging/look";
import { validateUuid } from "@/lib/messaging/validation";

import { HolorieView } from "./HolorieView";

export const dynamic = "force-dynamic";

export const metadata: Metadata = { title: "Our Holorie" };

export default async function HoloriePage({ params }: { params: Promise<{ conversationId: string }> }) {
  const session = await getSession();
  if (session.state !== "signed-in") {
    redirect("/sign-in");
  }
  const { conversationId } = await params;
  if (validateUuid(conversationId, "conversation ID")) {
    redirect("/app");
  }
  const res = await getConversationAction(conversationId);
  if (!res.ok) {
    redirect(res.expired ? "/sign-in?expired=1" : "/app");
  }
  return <HolorieView conversationId={conversationId} peerName={chatName(res.conversation)} />;
}
