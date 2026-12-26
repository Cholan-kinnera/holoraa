import { signOutAction } from "@/app/app/actions";
import { clearDrafts } from "@/lib/drafts";
import { wipeDevice } from "@/lib/e2e/client";
import { dropPush } from "@/lib/pwa";

/** Signing out removes this browser's keys and push subscription and drafts. */
export async function signOutHere(userId: string) {
  clearDrafts(userId);
  await dropPush();
  await wipeDevice(userId, true);
  await signOutAction();
}
