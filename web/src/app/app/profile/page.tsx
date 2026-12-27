import { redirect } from "next/navigation";

import { AvatarPicker } from "@/components/app/AvatarPicker";
import { InstallApp } from "@/components/app/DeviceSettings";
import { ProfileForm } from "@/components/app/ProfileForm";
import { ProfileHeader } from "@/components/app/ProfileHeader";
import { SignOutButton } from "@/components/app/SignOutButton";
import { getFollowPeopleAction, getPublicProfileAction } from "@/app/app/actions";
import { getSession } from "@/lib/auth/server";
import { filterPeople } from "@/lib/people";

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

  const [me, people] =
    !needsSetup && session.user.username
      ? await Promise.all([getPublicProfileAction(session.user.username), getFollowPeopleAction()])
      : [null, null];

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
        <ProfileHeader
          user={session.user}
          counts={me?.ok ? me.profile : null}
          circle={people?.ok ? filterPeople(people.people, "circle") : null}
        />
      )}
      {needsSetup ? (
        <>
          <div className="profile__edit">
            <AvatarPicker user={session.user} />
            <ProfileForm user={session.user} isSetup needsPassword={!session.hasPassword} />
          </div>
          <InstallApp />
          <SignOutButton userId={session.user.id} />
        </>
      ) : null}
    </section>
  );
}
