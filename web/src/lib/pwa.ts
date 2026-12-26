/** Browser side of the installable app: service worker, Web Push and the install prompt. */
import { deletePushAction, getPushKeyAction, putPushAction } from "@/app/app/messages/actions";

export const isIos = () =>
  /iPad|iPhone|iPod/.test(navigator.userAgent) || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);

export const isStandalone = () => window.matchMedia("(display-mode: standalone)").matches;

export const pushSupported = () => "serviceWorker" in navigator && "PushManager" in window && "Notification" in window;

export async function currentSubscription(): Promise<PushSubscription | null> {
  if (!pushSupported()) return null;
  const registration = await navigator.serviceWorker.getRegistration();
  return (await registration?.pushManager.getSubscription()) ?? null;
}

async function registerWorker() {
  await navigator.serviceWorker.register("/sw.js");
  return navigator.serviceWorker.ready;
}

/** Who turned notifications on in this browser. */
const OWNER = "holoraa.push.user";

const base64Url = (bytes: ArrayBuffer) =>
  btoa(String.fromCharCode(...new Uint8Array(bytes)))
    .replace(/\+/g, "-")
    .replace(/\//g, "_")
    .replace(/=+$/, "");

/** On app open: register the worker and re-send this person's subscription, which sign-out drops. */
export async function startPwa(userId: string) {
  if (!("serviceWorker" in navigator)) return;
  const registration = await registerWorker();
  let subscription = await currentSubscription();
  if (!subscription) return;
  // Someone else opted in here: notifications are not theirs to inherit.
  if (localStorage.getItem(OWNER) !== userId) {
    await subscription.unsubscribe();
    return;
  }
  // A new server key makes the old subscription useless: make another.
  const key = await getPushKeyAction();
  const used = subscription.options.applicationServerKey;
  if (key.ok && used && base64Url(used) !== key.publicKey) {
    await subscription.unsubscribe();
    subscription = await registration.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: key.publicKey });
  }
  await putPushAction(subscription.endpoint);
}

/** Call from a tap. Returns a message to show when it did not work, otherwise null. */
export async function enablePush(publicKey: string, userId: string): Promise<string | null> {
  // Asked first, while the tap still counts as a user gesture.
  if ((await Notification.requestPermission()) !== "granted") return "Notifications were not allowed.";
  const registration = await registerWorker();
  const subscription = await registration.pushManager.subscribe({
    userVisibleOnly: true,
    applicationServerKey: publicKey,
  });
  // Leaving a half-made subscription behind would switch itself on later.
  const result = await putPushAction(subscription.endpoint).catch(() => null);
  if (result?.ok) {
    localStorage.setItem(OWNER, userId);
    return null;
  }
  await subscription.unsubscribe();
  return result?.message ?? "Couldn’t turn notifications on.";
}

export async function disablePush() {
  const subscription = await currentSubscription();
  if (!subscription) return;
  // The browser side is what stops notifications, so it happens even if the server call fails.
  await deletePushAction(subscription.endpoint).catch(() => null);
  await subscription.unsubscribe();
}

/** For sign-out: never throws and never waits more than two seconds. */
export async function dropPush() {
  await Promise.race([
    currentSubscription()
      .then((subscription) => subscription?.unsubscribe())
      .catch(() => false),
    new Promise((resolve) => setTimeout(resolve, 2000)),
  ]);
}

interface InstallPromptEvent extends Event {
  prompt(): Promise<unknown>;
}

// The browser fires this once, often before the profile page is open, so it is kept here.
let installEvent: InstallPromptEvent | null = null;
const listeners = new Set<() => void>();

function setInstallEvent(event: InstallPromptEvent | null) {
  installEvent = event;
  listeners.forEach((listener) => listener());
}

if (typeof window !== "undefined") {
  window.addEventListener("beforeinstallprompt", (event) => {
    event.preventDefault();
    setInstallEvent(event as InstallPromptEvent);
  });
  window.addEventListener("appinstalled", () => setInstallEvent(null));
}

export const installPrompt = () => installEvent;

export function subscribeInstallPrompt(listener: () => void) {
  listeners.add(listener);
  return () => void listeners.delete(listener);
}

export async function install() {
  const event = installEvent;
  setInstallEvent(null); // a prompt can be used once
  await event?.prompt();
}
