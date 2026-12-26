import Link from "next/link";
import { redirect } from "next/navigation";

import { AvatarPicker } from "@/components/app/AvatarPicker";
import { ChatSettings } from "@/components/app/ChatSettings";
import { DeleteAccount } from "@/components/app/DeleteAccount";
import { InstallApp } from "@/components/app/DeviceSettings";
import { ProfileForm } from "@/components/app/ProfileForm";
import { ProfileHeader } from "@/components/app/ProfileHeader";
import { SignOutButton } from "@/components/app/SignOutButton";
import { getPublicProfileAction } from "@/app/app/actions";
import { getSession } from "@/lib/auth/server";

export const dynamic = "force-dynamic";

export const metadata = {
  title: "Profile",
};

export default async function ProfilePage({
  searchParams,
}: {
  searchParams?: Promise<{ setup?: string }>;
}) {
  const session = await getSession();
  if (session.state !== "signed-in") {
    redirect("/sign-in");
  }
  const resolvedParams = searchParams ? await searchParams : undefined;
  const needsSetup = resolvedParams?.setup === "1" || !session.user.profileComplete;

  const me = !needsSetup && session.user.username ? await getPublicProfileAction(session.user.username) : null;

  return (
    <section className="profile" aria-labelledby="profile-title">
      {needsSetup ? (
        <>
          <h1 id="profile-title" className="profile__title">
            Set up your profile
          </h1>
          <p className="banner" role="status">
            Choose a username to finish setting up your profile.
          </p>
        </>
      ) : (
        <ProfileHeader user={session.user} counts={me?.ok ? me.profile : null} />
      )}
      <div id="edit" className="profile__edit">
        <AvatarPicker user={session.user} />
        <ProfileForm user={session.user} isSetup={needsSetup} needsPassword={needsSetup && !session.hasPassword} />
      </div>
      {needsSetup ? null : <ChatSettings userId={session.user.id} />}
      {needsSetup ? null : (
        <Link href="/app/password" className="btn btn--ghost">
          Change password
        </Link>
      )}
      <InstallApp />
      <SignOutButton userId={session.user.id} />
      {!needsSetup && session.user.username ? <DeleteAccount username={session.user.username} userId={session.user.id} /> : null}
    </section>
  );
}
