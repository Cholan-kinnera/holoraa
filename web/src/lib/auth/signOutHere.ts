import { signOutAction } from "@/app/app/actions";
import { wipeDevice } from "@/lib/e2e/client";

/** Signing out removes this browser's keys, here and on the server. */
export async function signOutHere(userId: string) {
  await wipeDevice(userId, true);
  await signOutAction();
}
