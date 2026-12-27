/** Short tones made in the browser: no audio files. The switch is per device. */
const KEY = "holoraa.sounds";

let ctx: AudioContext | null = null;

export const soundsOn = (): boolean => localStorage.getItem(KEY) !== "off";
export const setSoundsOn = (on: boolean): void => localStorage.setItem(KEY, on ? "on" : "off");

/** Browsers allow sound only after a tap or key press: call this from one. */
export function unlockSounds(): void {
  if (typeof AudioContext === "undefined") return;
  ctx ??= new AudioContext();
  if (ctx.state === "suspended") void ctx.resume();
}

/** [frequency in Hz, start in seconds] for each note. */
const TONES = {
  sent: [[520, 0], [780, 0.06]],
  received: [[660, 0]],
  elsewhere: [[880, 0], [660, 0.13]],
} as const;

export function playSound(kind: keyof typeof TONES): void {
  if (!ctx || ctx.state !== "running" || !soundsOn()) return;
  for (const [frequency, at] of TONES[kind]) {
    const start = ctx.currentTime + at;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.frequency.value = frequency;
    gain.gain.setValueAtTime(0.0001, start);
    gain.gain.exponentialRampToValueAtTime(0.08, start + 0.01);
    gain.gain.exponentialRampToValueAtTime(0.0001, start + 0.11);
    osc.connect(gain).connect(ctx.destination);
    osc.start(start);
    osc.stop(start + 0.12);
  }
}

/** Ringtones: [frequency, start] per note, repeated while ringing. */
export const RINGTONES = {
  chime: { label: "Chime", notes: [[660, 0], [880, 0.18], [990, 0.36], [660, 0.8], [880, 0.98], [990, 1.16]] },
  pulse: { label: "Pulse", notes: [[740, 0], [740, 0.16], [740, 0.32], [740, 0.9], [740, 1.06], [740, 1.22]] },
  drift: { label: "Drift", notes: [[523, 0], [659, 0.3], [784, 0.6], [659, 0.9]] },
} as const;
export type Ringtone = keyof typeof RINGTONES;
const RINGTONE_KEY = "holoraa.ringtone";

export const getRingtone = (): Ringtone => {
  const saved = localStorage.getItem(RINGTONE_KEY);
  return saved && Object.hasOwn(RINGTONES, saved) ? (saved as Ringtone) : "chime";
};
export const setRingtone = (tone: Ringtone): void => localStorage.setItem(RINGTONE_KEY, tone);

/** Plays notes once. The returned function cuts them off. */
function play(notes: readonly (readonly [number, number])[], volume: number, length: number): () => void {
  if (!ctx || !soundsOn()) return () => {};
  const out = ctx.createGain();
  out.gain.value = volume;
  out.connect(ctx.destination);
  for (const [frequency, at] of notes) {
    const start = ctx.currentTime + at;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.frequency.value = frequency;
    gain.gain.setValueAtTime(0.0001, start);
    gain.gain.exponentialRampToValueAtTime(1, start + 0.02);
    gain.gain.exponentialRampToValueAtTime(0.0001, start + length);
    osc.connect(gain).connect(out);
    osc.start(start);
    osc.stop(start + length);
  }
  return () => out.disconnect();
}

let cutPreview = () => {};
/** One round of a ringtone, to hear it in Settings. */
export function previewRingtone(tone: Ringtone): void {
  unlockSounds();
  cutPreview();
  cutPreview = play(RINGTONES[tone].notes, 0.12, 0.2);
}

/** Loops until the returned function is called: my ringtone, or the caller's quiet ringback. */
export function startRinging(kind: "incoming" | "ringback"): () => void {
  unlockSounds(); // some browsers allow it without a tap; others wait for the first one
  let cut = () => {};
  const round = () => {
    cut();
    if (kind === "ringback") cut = play([[440, 0], [480, 0]], 0.07, 1.2);
    else {
      cut = play(RINGTONES[getRingtone()].notes, 0.3, 0.24);
      // Phones only, and only after the page has been touched.
      navigator.vibrate?.([300, 200, 300]);
    }
  };
  round();
  const timer = setInterval(round, 2600);
  return () => {
    clearInterval(timer);
    cut();
    if (kind === "incoming") navigator.vibrate?.(0);
  };
}

/** A short pop: rising when a call is picked up, falling when it ends. */
export function playPop(kind: "picked" | "ended"): void {
  if (!ctx || ctx.state !== "running" || !soundsOn()) return;
  const start = ctx.currentTime;
  const [from, to] = kind === "picked" ? [380, 900] : [620, 170];
  const osc = ctx.createOscillator();
  const gain = ctx.createGain();
  osc.frequency.setValueAtTime(from, start);
  osc.frequency.exponentialRampToValueAtTime(to, start + 0.09);
  gain.gain.setValueAtTime(0.0001, start);
  gain.gain.exponentialRampToValueAtTime(0.3, start + 0.008);
  gain.gain.exponentialRampToValueAtTime(0.0001, start + 0.14);
  osc.connect(gain).connect(ctx.destination);
  osc.start(start);
  osc.stop(start + 0.15);
}

export const buzz = (): void => void navigator.vibrate?.(12);
