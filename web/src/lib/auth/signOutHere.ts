import { signOutAction } from "@/app/app/actions";
import { wipeDevice } from "@/lib/e2e/client";
import { dropPush } from "@/lib/pwa";

/** Signing out removes this browser's keys and push subscription. */
export async function signOutHere(userId: string) {
  await dropPush();
  await wipeDevice(userId, true);
  await signOutAction();
}
