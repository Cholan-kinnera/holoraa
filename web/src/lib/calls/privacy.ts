// Two things on top of the call's encryption: a code both people can compare,
// and voice packets that give nothing away by their size.

import { utf8 } from "@/lib/e2e/bytes";

/** 64 pictures that are hard to confuse, with a word short enough for a phone to say aloud. Never reorder: both sides must agree. */
const PICTURES = (
  "🐶 dog,🐱 cat,🦁 lion,🐴 horse,🐷 pig,🐘 elephant,🐰 rabbit,🐼 panda,🐔 chicken,🐧 penguin,🐢 turtle,🐟 fish,🐙 octopus,🦋 butterfly,🌵 cactus,🌻 flower," +
  "🥕 carrot,🌍 globe,🌙 moon,☁️ cloud,🔥 fire,🍌 banana,🍎 apple,🍇 grapes,🌽 corn,🍕 pizza,🎂 cake,❤️ heart,🤖 robot,🎩 hat,👓 glasses,🔧 spanner," +
  "🎅 santa,👍 thumbs up,☂️ umbrella,🍋 lemon,⏰ clock,🎁 gift,💡 light bulb,📕 book,✏️ pencil,📎 clip,✂️ scissors,🔒 lock,🔑 key,🔨 hammer,☎️ phone,🏁 flag," +
  "🚂 train,🚲 bicycle,✈️ plane,🚀 rocket,🏆 trophy,⚽ ball,🎸 guitar,🎺 trumpet,🔔 bell,⚓ anchor,🎧 headset,📁 folder,📌 pin,🍩 donut,👑 crown,💎 diamond"
)
  .split(",")
  .map((p) => ({ emoji: p.slice(0, p.indexOf(" ")), name: p.slice(p.indexOf(" ") + 1) }));

export type CallCode = typeof PICTURES;

/**
 * Six pictures from the two signed descriptions, exactly as sent and received:
 * both sides' identity keys and connection fingerprints are in them. Someone in
 * the middle has a different pair with each person. Six pictures are only 36 bits,
 * so each try is made slow: finding a pair that matches would take around 2^56
 * hashes while the call is still connecting.
 */
export async function callCode(callId: string, offer: string, answer: string): Promise<CallCode> {
  const key = await crypto.subtle.importKey("raw", utf8(JSON.stringify([offer, answer])), "PBKDF2", false, ["deriveBits"]);
  const salt = utf8(`holoraa/call-code/v1/${callId}`);
  const bits = await crypto.subtle.deriveBits({ name: "PBKDF2", hash: "SHA-256", salt, iterations: 1_000_000 }, key, 48);
  return Array.from(new Uint8Array(bits), (byte) => PICTURES[byte & 63]!);
}

/**
 * For the description we receive, which decides how we send: every voice packet
 * the same size, silence included, and no loudness number beside it. Otherwise
 * the relay could see the rhythm of speech without decrypting anything.
 */
export function evenVoice(sdp: string): string {
  const out = sdp.replace(/^a=extmap:\S+ urn:ietf:params:rtp-hdrext:ssrc-audio-level.*\r?\n/gm, "");
  const opus = /^a=rtpmap:(\d+) opus\/48000/im.exec(out)?.[1];
  if (!opus) return out;
  const fmtp = new RegExp(`^a=fmtp:${opus} (.*?)(\\r?)$`, "m");
  if (!fmtp.test(out)) return out.replace(new RegExp(`^(a=rtpmap:${opus} .*?)(\\r?\\n)`, "m"), `$1$2a=fmtp:${opus} cbr=1;usedtx=0$2`);
  return out.replace(fmtp, (_, params: string, cr: string) => {
    const kept = params.split(";").filter((p) => !/^\s*(cbr|usedtx)=/i.test(p));
    return `a=fmtp:${opus} ${[...kept, "cbr=1", "usedtx=0"].join(";")}${cr}`;
  });
}
