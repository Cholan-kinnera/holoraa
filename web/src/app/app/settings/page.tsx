import { AccountSection } from "./AccountSection";

export const metadata = { title: "Settings" };

/** Phones show only the list here; wide screens show the account beside it. */
export default function SettingsPage() {
  return (
    <div className="settings__default settings__body">
      <AccountSection />
    </div>
  );
}
