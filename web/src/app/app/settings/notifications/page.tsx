import { ChatSettings } from "@/components/app/ChatSettings";

import { requireUser } from "../user";

export const metadata = { title: "Notification settings" };

export default async function NotificationSettingsPage() {
  const user = await requireUser();

  return (
    <>
      <h2>Notifications and sounds</h2>
      <ChatSettings userId={user.id} section="notifications" />
    </>
  );
}
