import Link from "next/link";
import { redirect } from "next/navigation";

import { getSession } from "@/lib/auth/server";

import { PasswordForm } from "./PasswordForm";

export const dynamic = "force-dynamic";

export const metadata = {
  title: "Password",
};

export default async function PasswordPage() {
  const session = await getSession();
  if (session.state !== "signed-in") {
    redirect("/sign-in");
  }
  if (!session.user.profileComplete || session.user.username === null) {
    redirect("/app/profile?setup=1");
  }

  return (
    <section className="profile" aria-labelledby="password-title">
      <h1 id="password-title" className="profile__title">
        {session.canSetPassword ? "Set a new password" : "Change password"}
      </h1>
      {!session.hasPassword && !session.canSetPassword ? (
        // There is no current password to ask for: only a code can set the first one.
        <>
          <p className="muted">You sign in with an email code today. A password is a faster way in.</p>
          <Link href="/sign-in?code=reset" className="btn btn--ghost">
            Email me a code to set a password
          </Link>
        </>
      ) : (
        <>
          <p className="muted">Saving signs you out on your other devices.</p>
          <PasswordForm username={session.user.username} email={session.user.email} askCurrent={!session.canSetPassword} />
        </>
      )}
    </section>
  );
}
