import { AvatarPicker } from "@/components/app/AvatarPicker";
import { DeleteAccount } from "@/components/app/DeleteAccount";
import { ProfileForm } from "@/components/app/ProfileForm";

import { requireUser } from "./user";

export async function AccountSection() {
  const user = await requireUser();

  return (
    <>
      <h2>Edit profile</h2>
      <div className="profile__edit">
        <AvatarPicker user={user} />
        <ProfileForm user={user} />
      </div>
      <DeleteAccount username={user.username} userId={user.id} />
    </>
  );
}
