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

export const buzz = (): void => void navigator.vibrate?.(12);
