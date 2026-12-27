/** Offered when choosing an emoji. Any other single emoji still shows when received. */
export const EMOJI_GROUPS = [
  {
    label: "Faces",
    emoji: "😀 😂 🤣 🥹 😊 😍 🥰 😘 😜 🤪 😎 🤩 🥳 🤔 🫡 🤭 🙄 😏 😴 🥱 😅 😬 😮 😳 🥺 😢 😭 😤 😡 🤯 😱 🤢 🤡 💀 👻 🫠",
  },
  { label: "Hands", emoji: "👍 👎 👏 🙌 🙏 🤝 💪 👋 ✌️ 🤞 🤟 🫶 👌 🤌 👀 🫂" },
  { label: "Hearts", emoji: "❤️ 🧡 💛 💚 💙 💜 🖤 🤍 💕 💖 💔 ❤️‍🔥 💯 🔥 ✨ ⭐" },
  { label: "Things", emoji: "🎉 🎂 🎁 🎬 🎮 🎧 🎵 📸 ⚽ 🏏 🏆 🚗 ✈️ 🏠 💡 💸 ☕ 🍕 🍔 🍿 🍫 🌹 🌙 ☀️ 🌈 🌧️ 🐶 🐱 🐼 🦋" },
].map(({ label, emoji }) => ({ label, emoji: emoji.split(" ") }));

const OFFERED = new Set(EMOJI_GROUPS.flatMap((g) => g.emoji));

/** Every emoji in the Unicode standard. Null in a browser too old for the "v" flag. */
const STANDARD = (() => {
  try {
    return new RegExp("^\\p{RGI_Emoji}$", "v");
  } catch {
    return null;
  }
})();

/**
 * Exactly one real emoji. A reaction comes from another person, so nothing else
 * may show as one: not text, and not an emoji with accents piled onto it.
 */
export function isEmoji(text: string | null): text is string {
  return text !== null && (OFFERED.has(text) || !!STANDARD?.test(text));
}
