// Turns what a person picked or recorded into bytes ready to be locked.
import type { ChatFile } from "./reply";

/** What a new file message needs; the key is added when it is locked. */
export interface Media {
  blob: Blob;
  about: Omit<Extract<ChatFile, { kind: "photo" }>, "key"> | Omit<Extract<ChatFile, { kind: "voice" }>, "key">;
}

const MAX_SIDE = 2048;
const MAX_PICKED = 40 * 1024 * 1024;
/** Leaves room for the padding under the server's 5 MB. */
const MAX_BYTES = 5 * 1024 * 1024 - 32 * 1024;
export const MAX_VOICE_SECS = 300;
export const WAVE_BARS = 40;

const toJpeg = (canvas: HTMLCanvasElement, quality: number) =>
  new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, "image/jpeg", quality));

/**
 * Draws the photo again at a sensible size. The new file holds only the
 * picture: no place, time or camera details.
 */
export async function preparePhoto(file: Blob): Promise<Media> {
  if (file.size > MAX_PICKED) throw new Error("That photo is too large. Pick one under 40 MB.");
  const bitmap = await createImageBitmap(file).catch(() => {
    throw new Error("This browser can’t open that photo. Try a JPEG or PNG.");
  });
  const scale = Math.min(1, MAX_SIDE / Math.max(bitmap.width, bitmap.height));
  const canvas = document.createElement("canvas");
  canvas.width = Math.max(1, Math.round(bitmap.width * scale));
  canvas.height = Math.max(1, Math.round(bitmap.height * scale));
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("Couldn’t prepare that photo. Try again.");
  ctx.fillStyle = "#fff"; // JPEG has no see-through
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  bitmap.close();
  for (const quality of [0.85, 0.6, 0.35]) {
    const blob = await toJpeg(canvas, quality);
    if (blob && blob.size <= MAX_BYTES) return { blob, about: { kind: "photo", w: canvas.width, h: canvas.height } };
  }
  throw new Error("Couldn’t prepare that photo. Try another one.");
}

/** 40 digits from 0 to 9: how loud each part of the recording is. */
export function waveOf(samples: Float32Array): string {
  const step = samples.length / WAVE_BARS;
  const peaks = Array.from({ length: WAVE_BARS }, (_, i) => {
    let peak = 0;
    for (let j = Math.floor(i * step); j < Math.floor((i + 1) * step); j++) peak = Math.max(peak, Math.abs(samples[j]!));
    return peak;
  });
  const loudest = Math.max(...peaks, 0.01);
  return peaks.map((p) => Math.round((p / loudest) * 9)).join("");
}

// The first one this browser records. Safari plays only the first on older versions.
const VOICE_TYPES = ["audio/mp4;codecs=mp4a.40.2", "audio/webm;codecs=opus", "audio/mp4", "audio/ogg;codecs=opus"];

export interface Recording {
  /** Frees the microphone and keeps what was recorded. */
  stop: () => void;
  /** Ends it and gives the voice note. */
  finish: () => Promise<Media>;
  /** Ends it and throws it away. */
  cancel: () => void;
}

export async function startRecording(): Promise<Recording> {
  if (!navigator.mediaDevices?.getUserMedia || typeof MediaRecorder === "undefined") {
    throw new Error("This browser can’t record voice notes.");
  }
  const stream = await navigator.mediaDevices.getUserMedia({ audio: true }).catch(() => {
    throw new Error("Allow the microphone to record a voice note.");
  });
  const free = () => stream.getTracks().forEach((t) => t.stop());
  try {
    const mimeType = VOICE_TYPES.find((t) => MediaRecorder.isTypeSupported(t));
    const recorder = new MediaRecorder(stream, { mimeType, audioBitsPerSecond: 32_000 });
    const parts: Blob[] = [];
    recorder.ondataavailable = (e) => parts.push(e.data);
    const stopped = new Promise<void>((resolve) => {
      recorder.onstop = () => resolve();
    });
    const stop = () => {
      if (recorder.state !== "inactive") recorder.stop();
      free();
    };
    recorder.start(1000);
    return {
      stop,
      cancel: stop,
      finish: async () => {
        stop();
        await stopped;
        const mime = recorder.mimeType.split(";")[0]!;
        const blob = new Blob(parts, { type: mime });
        const ctx = new AudioContext();
        try {
          const audio = await ctx.decodeAudioData(await blob.arrayBuffer());
          if (audio.duration < 0.5) throw new Error("short");
          return {
            blob,
            about: {
              kind: "voice",
              secs: Math.min(MAX_VOICE_SECS + 5, Math.max(1, Math.round(audio.duration))),
              mime: mime as "audio/mp4",
              wave: waveOf(audio.getChannelData(0)),
            },
          };
        } catch {
          throw new Error("That was too short. Record a little longer.");
        } finally {
          void ctx.close();
        }
      },
    };
  } catch {
    free();
    throw new Error("This browser can’t record voice notes.");
  }
}
