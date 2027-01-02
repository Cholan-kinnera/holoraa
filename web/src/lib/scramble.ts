/** The share of a character's own journey spent flickering. */
const FLICKER = 0.3;

/**
 * Text part of the way from one string to another (p from 0 to 1). Characters
 * turn over in reading order, flickering through the characters of `to`. The
 * same p always gives the same text, so scrolling back undoes it exactly.
 */
export function scramble(from: string, to: string, p: number): string {
  if (p <= 0) return from;
  if (p >= 1) return to;
  const a = [...from];
  const b = [...to];
  const glyphs = b.filter((c) => c !== "…");
  const length = Math.round(a.length + (b.length - a.length) * p);
  let out = "";
  for (let i = 0; i < length; i++) {
    const starts = (i / length) * (1 - FLICKER);
    const settled = b[i];
    if (p >= starts + FLICKER && settled !== undefined) out += settled;
    else if (p >= starts || a[i] === undefined) out += glyphs[(i * 7 + Math.floor(p * 60)) % glyphs.length] ?? "";
    else out += a[i];
  }
  return out;
}
