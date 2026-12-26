import { redirect } from "next/navigation";

import { getSession } from "@/lib/auth/server";

/** Settings are for a signed-in account that has finished setup. */
export async function requireUser() {
  const session = await getSession();
  if (session.state !== "signed-in") {
    redirect("/sign-in");
  }
  const { username } = session.user;
  if (!session.user.profileComplete || username === null) {
    redirect("/app/profile?setup=1");
  }
  return { ...session.user, username };
}
