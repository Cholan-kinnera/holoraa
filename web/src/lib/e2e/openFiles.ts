// Photos and voice notes opened in this tab. Memory only: nothing is written to
// the device, and signing out empties it.
import { unlockFile } from "./file";

/** The file is no longer stored: deleted, or past its 30 days. */
export class FileGoneError extends Error {}

const KEEP = 60;
const open = new Map<string, Promise<string>>();
/** How many places on screen show each file; those are never dropped to make room. */
const shown = new Map<string, number>();

export function showFile(id: string): () => void {
  shown.set(id, (shown.get(id) ?? 0) + 1);
  return () => {
    const left = shown.get(id)! - 1;
    if (left) shown.set(id, left);
    else shown.delete(id);
  };
}

function drop(id: string) {
  const url = open.get(id);
  open.delete(id);
  void url?.then((u) => URL.revokeObjectURL(u)).catch(() => {});
}

export function closeFile(id: string): void {
  drop(id);
}

export function closeAllFiles(): void {
  for (const id of [...open.keys()]) drop(id);
}

/** My own file, before and after it is sent. */
export function seedFile(id: string, blob: Blob): void {
  remember(id, Promise.resolve(URL.createObjectURL(blob)));
}

function remember(id: string, url: Promise<string>) {
  open.set(id, url);
  if (open.size <= KEEP) return;
  const unused = [...open.keys()].find((k) => k !== id && !shown.has(k));
  if (unused) drop(unused);
}

/** An address for the unlocked file, usable in this tab only. */
export function openFile(id: string, key: string, mime: string): Promise<string> {
  const known = open.get(id);
  if (known) {
    // Newest last, so the one dropped is the one longest unused.
    open.delete(id);
    open.set(id, known);
    return known;
  }
  const url = load(id, key, mime);
  remember(id, url);
  url.catch(() => {
    if (open.get(id) === url) open.delete(id); // so it can be tried again
  });
  return url;
}

async function load(id: string, key: string, mime: string): Promise<string> {
  const link = await fetch(`/files/${encodeURIComponent(id)}`, { cache: "no-store" });
  if (link.status === 404) throw new FileGoneError();
  if (!link.ok) throw new Error("no link");
  const { url } = (await link.json()) as { url: string };
  const res = await fetch(url, { credentials: "omit", referrerPolicy: "no-referrer", cache: "no-store" });
  if (res.status === 404) throw new FileGoneError();
  if (!res.ok) throw new Error("no file");
  const bytes = await unlockFile(new Uint8Array(await res.arrayBuffer()), key);
  return URL.createObjectURL(new Blob([bytes], { type: mime }));
}
