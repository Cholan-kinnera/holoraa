"use server";

import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";

import {
  deleteAccount,
  followUser,
  getNotes,
  getNotifications,
  setNote,
  markNotificationsSeen,
  getPublicProfile,
  listFollowPeople,
  removeFollower,
  saveProfile,
  searchUsers,
  setPassword,
  signOut,
  unfollowUser,
  uploadAvatar,
  type FlowResult,
  type FollowPerson,
  type Note,
  type Notification,
  type UserSummary,
} from "@/lib/auth/flows";
import { applyCookies, clearSessionCookies, currentCookieHeader, getSession, readOnlyContext, requestContext } from "@/lib/auth/server";
import {
  validateBio,
  validateDisplayName,
  validatePassword,
  validateUsername,
} from "@/lib/auth/validation";
import { AVATAR_MAX_BYTES, CHARACTERS, characterPath } from "@/lib/avatars";

export interface ProfileState {
  status: "idle" | "saved" | "error";
  message: string | null;
  /** The password was refused; signing in with a code again can get past it. */
  reauth?: boolean;
}

export interface PasswordFormState {
  error: string | null;
  reauth?: boolean;
}

/** Sets or changes the password, then goes to the app. */
export async function setPasswordAction(_previous: PasswordFormState, formData: FormData): Promise<PasswordFormState> {
  const password = String(formData.get("password") ?? "");
  const current = formData.get("currentPassword");
  if (current !== null && (typeof current !== "string" || current.length < 1 || current.length > 128)) {
    return { error: "Enter your current password." };
  }
  const session = await getSession();
  if (session.state === "signed-out" || session.state === "expired") {
    redirect("/sign-in?expired=1");
  }
  const forbidden = session.state === "signed-in" ? [session.user.username ?? "", session.user.email] : [];
  const invalid = validatePassword(password, ...forbidden);
  if (invalid !== null) {
    return { error: invalid };
  }
  const context = await requestContext();
  if (!context.ok) {
    return { error: context.message };
  }
  const result = await setPassword(context.client, {
    origin: context.origin,
    cookieHeader: await currentCookieHeader(),
    password,
    currentPassword: current ?? undefined,
  });
  if (!result.ok) {
    if (result.expired === true) {
      redirect("/sign-in?expired=1");
    }
    return { error: result.message, reauth: result.reauth };
  }
  redirect("/app");
}

/**
 * Revokes the session and clears the cookie. If the API cannot confirm the
 * revocation, the browser's cookie is still cleared. The server-side session
 * then stays valid until it expires, and the UI says nothing more than
 * "signed out".
 */
export async function signOutAction(): Promise<void> {
  const context = await requestContext();
  if (context.ok) {
    const result = await signOut(context.client, {
      origin: context.origin,
      cookieHeader: await currentCookieHeader(),
    });
    if (result.ok) {
      await applyCookies(result.cookies);
    } else {
      await clearSessionCookies();
    }
  } else {
    await clearSessionCookies();
  }
  redirect("/sign-in");
}

export interface DeleteAccountState {
  message: string | null;
}

/**
 * Permanently deletes the account, clears the session cookie, and sends the
 * browser to the landing page. On any failure nothing is deleted.
 */
export async function deleteAccountAction(
  _previous: DeleteAccountState,
  formData: FormData,
): Promise<DeleteAccountState> {
  const confirmUsername = String(formData.get("confirmUsername") ?? "").trim();
  if (confirmUsername === "" || confirmUsername.length > 64) {
    return { message: "Type your username to confirm." };
  }
  const context = await requestContext();
  if (!context.ok) {
    return { message: context.message };
  }
  const result = await deleteAccount(context.client, {
    origin: context.origin,
    cookieHeader: await currentCookieHeader(),
    confirmUsername,
  });
  if (!result.ok) {
    if (result.expired === true) {
      redirect("/sign-in?expired=1");
    }
    return { message: result.message };
  }
  await applyCookies(result.cookies);
  await clearSessionCookies();
  redirect("/?deleted=1");
}

/**
 * Saves the profile. An empty bio is sent as null, which clears it. Setup also
 * sends a password, saved after the profile.
 */
export async function updateProfileAction(_previous: ProfileState, formData: FormData): Promise<ProfileState> {
  const username = String(formData.get("username") ?? "").trim();
  const displayName = String(formData.get("displayName") ?? "").trim();
  const bio = String(formData.get("bio") ?? "").trim();
  const isSetup = formData.get("isSetup") === "1";
  const password = isSetup ? formData.get("password") : null;

  const problem = [
    validateUsername(username),
    validateDisplayName(displayName),
    validateBio(bio),
    password === null ? null : validatePassword(String(password), username),
  ].find((message): message is string => message !== null);
  if (problem !== undefined) {
    return { status: "error", message: problem };
  }

  const context = await requestContext();
  if (!context.ok) {
    return { status: "error", message: context.message };
  }

  const result = await saveProfile(context.client, {
    origin: context.origin,
    cookieHeader: await currentCookieHeader(),
    values: {
      username,
      displayName,
      bio: bio === "" ? null : bio,
    },
  });
  if (!result.ok) {
    if (result.expired === true) {
      redirect("/sign-in?expired=1");
    }
    return { status: "error", message: result.message };
  }

  // Refresh the layout so the setup banner and the menu show the saved profile.
  revalidatePath("/app", "layout");
  if (password !== null) {
    const saved = await setPassword(context.client, {
      origin: context.origin,
      cookieHeader: await currentCookieHeader(),
      password: String(password),
    });
    if (!saved.ok) {
      if (saved.expired === true) {
        redirect("/sign-in?expired=1");
      }
      return { status: "error", message: saved.message, reauth: saved.reauth };
    }
  }
  if (isSetup) {
    redirect("/app");
  }
  return { status: "saved", message: "Profile saved." };
}

/** Uploads the cropped picture the browser made. */
export async function uploadAvatarAction(formData: FormData): Promise<FlowResult> {
  const image = formData.get("image");
  if (!(image instanceof Blob) || image.type !== "image/jpeg" || image.size > AVATAR_MAX_BYTES) {
    return { ok: false, message: "That picture couldn't be used." };
  }
  const context = await requestContext();
  if (!context.ok) {
    return { ok: false, message: context.message };
  }
  const result = await uploadAvatar(context.client, {
    origin: context.origin,
    cookieHeader: await currentCookieHeader(),
    image: await image.arrayBuffer(),
  });
  if (result.ok) {
    revalidatePath("/app", "layout");
  }
  return result;
}

/** Picks a built-in character, or clears the picture with null. */
export async function chooseAvatarAction(avatarUrl: string | null): Promise<FlowResult> {
  if (avatarUrl !== null && !CHARACTERS.some((name) => characterPath(name) === avatarUrl)) {
    return { ok: false, message: "Choose one of the characters." };
  }
  const context = await requestContext();
  if (!context.ok) {
    return { ok: false, message: context.message };
  }
  const result = await saveProfile(context.client, {
    origin: context.origin,
    cookieHeader: await currentCookieHeader(),
    values: { avatarUrl },
  });
  if (!result.ok) {
    return { ok: false, message: result.message };
  }
  revalidatePath("/app", "layout");
  return { ok: true };
}

export async function getNotificationsAction(): Promise<FlowResult<{ notifications: Notification[] }>> {
  const context = await readOnlyContext();
  if (!context.ok) {
    return { ok: false, message: context.message };
  }
  return getNotifications(context.client, await currentCookieHeader());
}

export async function markNotificationsSeenAction(through: string): Promise<FlowResult> {
  if (through.length > 40 || Number.isNaN(Date.parse(through))) {
    return { ok: false, message: "Something went wrong. Try again." };
  }
  const context = await requestContext();
  if (!context.ok) {
    return { ok: false, message: context.message };
  }
  return markNotificationsSeen(context.client, {
    origin: context.origin,
    cookieHeader: await currentCookieHeader(),
    through,
  });
}

export async function getNotesAction(): Promise<FlowResult<{ notes: Note[] }>> {
  const context = await readOnlyContext();
  if (!context.ok) {
    return { ok: false, message: context.message };
  }
  return getNotes(context.client, await currentCookieHeader());
}

export async function setNoteAction(body: string | null): Promise<FlowResult> {
  if (body !== null && (typeof body !== "string" || body.length > 240)) {
    return { ok: false, message: "A note is 1 to 60 characters on one line." };
  }
  const context = await requestContext();
  if (!context.ok) {
    return { ok: false, message: context.message };
  }
  return setNote(context.client, { origin: context.origin, cookieHeader: await currentCookieHeader(), body });
}

/** Authenticated user discovery search action. */
export async function searchUsersAction(
  query: string,
  limit = 10,
): Promise<FlowResult<{ users: UserSummary[] }>> {
  const context = await readOnlyContext();
  if (!context.ok) {
    return { ok: false, message: context.message };
  }
  return searchUsers(context.client, {
    cookieHeader: await currentCookieHeader(),
    query,
    limit,
  });
}

/** Fetches a public user profile by username. */
export async function getPublicProfileAction(
  username: string,
): Promise<FlowResult<{ profile: UserSummary }>> {
  const context = await readOnlyContext();
  if (!context.ok) {
    return { ok: false, message: context.message };
  }
  return getPublicProfile(context.client, {
    cookieHeader: await currentCookieHeader(),
    username,
  });
}

/** Creates a directional follow edge to the target user. */
export async function followUserAction(
  username: string,
): Promise<FlowResult> {
  const context = await requestContext();
  if (!context.ok) {
    return { ok: false, message: context.message };
  }
  const result = await followUser(context.client, {
    origin: context.origin,
    cookieHeader: await currentCookieHeader(),
    username,
  });
  if (result.ok) {
    revalidatePath("/app", "layout");
  }
  return result;
}

/** Removes a directional follow edge to the target user. */
export async function unfollowUserAction(
  username: string,
): Promise<FlowResult> {
  const context = await requestContext();
  if (!context.ok) {
    return { ok: false, message: context.message };
  }
  const result = await unfollowUser(context.client, {
    origin: context.origin,
    cookieHeader: await currentCookieHeader(),
    username,
  });
  if (result.ok) {
    revalidatePath("/app", "layout");
  }
  return result;
}

export async function getFollowPeopleAction(): Promise<FlowResult<{ people: FollowPerson[] }>> {
  const context = await readOnlyContext();
  if (!context.ok) {
    return { ok: false, message: context.message };
  }
  return listFollowPeople(context.client, await currentCookieHeader());
}

export async function removeFollowerAction(username: string): Promise<FlowResult> {
  const usernameError = validateUsername(username);
  if (usernameError) {
    return { ok: false, message: usernameError };
  }
  const context = await requestContext();
  if (!context.ok) {
    return { ok: false, message: context.message };
  }
  const result = await removeFollower(context.client, {
    origin: context.origin,
    cookieHeader: await currentCookieHeader(),
    username,
  });
  if (result.ok) {
    revalidatePath("/app", "layout");
  }
  return result;
}
