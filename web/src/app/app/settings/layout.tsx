import type { ReactNode } from "react";

import { InstallApp } from "@/components/app/DeviceSettings";
import { SettingsBack, SettingsList } from "@/components/app/Settings";
import { SignOutButton } from "@/components/app/SignOutButton";

import { requireUser } from "./user";

export const dynamic = "force-dynamic";

export default async function SettingsLayout({ children }: { children: ReactNode }) {
  const user = await requireUser();

  return (
    <div className="settings">
      <div className="settings__grid">
        <SettingsList>
          <InstallApp />
          <SignOutButton userId={user.id} />
        </SettingsList>
        <div className="settings__body">
          <SettingsBack />
          {children}
        </div>
      </div>
    </div>
  );
}
