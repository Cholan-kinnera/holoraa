import { redirect } from "next/navigation";

import { getFollowPeopleAction } from "@/app/app/actions";
import { Holories } from "@/components/app/Holories";
import { getSession } from "@/lib/auth/server";

export const dynamic = "force-dynamic";

export const metadata = { title: "Holories" };

export default async function HoloriesPage() {
  const session = await getSession();
  if (session.state !== "signed-in") {
    redirect("/sign-in");
  }
  return <Holories me={session.user} result={await getFollowPeopleAction()} />;
}
