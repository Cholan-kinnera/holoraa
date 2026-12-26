import { BlockedPeople } from "@/components/app/BlockedPeople";
import { ChatSettings } from "@/components/app/ChatSettings";

import { requireUser } from "../user";

export const metadata = { title: "Privacy settings" };

export default async function PrivacySettingsPage() {
  const user = await requireUser();

  return (
    <>
      <h2>Privacy</h2>
      <ChatSettings userId={user.id} section="privacy" />
      <BlockedPeople />
    </>
  );
}
