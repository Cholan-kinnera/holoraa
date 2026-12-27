import { describe, expect, it } from "vitest";

import { decodeReaction, encodeFile, encodeReaction, encodeReply, parseBody, targetKey, type ChatFile } from "./reply";

const KEY = targetKey({ senderId: "11111111-1111-4111-8111-111111111111", clientMessageId: "22222222-2222-4222-8222-222222222222" });

describe("reply and reaction encoding", () => {
  it("round-trips a reply and leaves plain text alone", () => {
    expect(parseBody(encodeReply(KEY, "two\nlines"))).toEqual({ replyTo: KEY, text: "two\nlines", file: null });
    expect(parseBody("hello")).toEqual({ replyTo: null, text: "hello", file: null });
  });

  it("does not let typed text pose as a reply or a reaction", () => {
    expect(parseBody(encodeReply(null, `\u001ere:${KEY}\nfaked`)).replyTo).toBeNull();
    expect(decodeReaction(encodeReply(null, encodeReaction(KEY, "👍")), KEY)).toBeNull();
  });

  it("accepts a reaction only for the message it names, and never shows it as text", () => {
    const body = encodeReaction(KEY, "👍");
    expect(decodeReaction(body, KEY)).toBe("👍");
    expect(decodeReaction(body, targetKey({ senderId: "a", clientMessageId: "b" }))).toBeNull();
    expect(parseBody(body).text).not.toContain("👍");
  });
});

describe("photos and voice notes", () => {
  const key = "k".repeat(43);
  const photo: ChatFile = { kind: "photo", key, w: 800, h: 600 };
  const voice: ChatFile = { kind: "voice", key, secs: 72, mime: "audio/mp4", wave: "0123456789".repeat(4) };

  it("round-trips both, also as a reply, with a name for previews", () => {
    expect(parseBody(encodeFile(null, photo))).toEqual({ text: "📷 Photo", replyTo: null, file: photo });
    expect(parseBody(encodeFile(KEY, voice))).toEqual({ text: "🎤 Voice note, 1:12", replyTo: KEY, file: voice });
  });

  it("does not let typed text pose as a file", () => {
    expect(parseBody(encodeReply(null, encodeFile(null, photo))).file).toBeNull();
  });

  it("refuses anything out of shape and never shows the key", () => {
    const bad = [
      { ...photo, w: 0 },
      { ...photo, h: 1e9 },
      { ...photo, w: "800" },
      { ...photo, key: "short" },
      { ...voice, mime: "text/html" },
      { ...voice, wave: "<svg>" },
      { ...voice, secs: 1.5 },
      { kind: "page", key },
      null,
    ];
    for (const f of bad) {
      const seen = parseBody(encodeFile(null, f as unknown as ChatFile));
      expect(seen.file).toBeNull();
      expect(seen.text).not.toContain("k".repeat(5));
    }
    expect(parseBody(`${encodeFile(null, photo).slice(0, -3)}`).file).toBeNull();
  });
});
