// Safety numbers (ADR 0011): 60 digits both people see identically when
// their device identity keys match what the server handed out.

import { concat, fromB64u, toHex, utf8 } from "./bytes";

const subtle = globalThis.crypto.subtle;

/** Symmetric in the two people: the same number on both ends. */
export async function safetyNumber(mine: string[], theirs: string[]): Promise<string> {
  const side = (keys: string[]) => concat(...[...keys].sort().map((k) => fromB64u(k)));
  const [a, b] = [side(mine), side(theirs)].sort((x, y) => (toHex(x) < toHex(y) ? -1 : toHex(x) > toHex(y) ? 1 : 0));
  const data = concat(utf8("holoraa/e2e/v1/safety"), a!, utf8("|"), b!);
  const h1 = new Uint8Array(await subtle.digest("SHA-256", concat(Uint8Array.of(1), data)));
  const h2 = new Uint8Array(await subtle.digest("SHA-256", concat(Uint8Array.of(2), data)));
  const bytes = concat(h1, h2);
  const groups: string[] = [];
  for (let i = 0; i < 12; i++) {
    let n = 0;
    for (let j = 0; j < 5; j++) n = n * 256 + bytes[i * 5 + j]!;
    groups.push(String(n % 100000).padStart(5, "0"));
  }
  return groups.join(" ");
}
