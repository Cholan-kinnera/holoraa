import { cookies } from "next/headers";

import { ThemePicker } from "@/components/app/ThemePicker";
import { THEME_COOKIE } from "@/lib/theme";

export const metadata = { title: "Appearance" };

export default async function AppearancePage() {
  return (
    <>
      <h2>Appearance</h2>
      <ThemePicker initial={(await cookies()).get(THEME_COOKIE)?.value} />
    </>
  );
}
