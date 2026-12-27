import { describe, expect, it } from "vitest";

import { callCode, evenVoice } from "./privacy";

describe("callCode", () => {
  it("is the same for the same two descriptions, and changes with either or the call", async () => {
    const words = async (id: string, offer: string, answer: string) => (await callCode(id, offer, answer)).map((p) => p.name).join(" ");
    const code = await words("call", "offer", "answer");
    expect(code.split(" ").length).toBeGreaterThanOrEqual(6);
    expect(await words("call", "offer", "answer")).toBe(code);
    for (const [id, offer, answer] of [["call", "offer!", "answer"], ["call", "offer", "answer!"], ["call2", "offer", "answer"]] as const) {
      expect(await words(id, offer, answer)).not.toBe(code);
    }
  });
});

describe("evenVoice", () => {
  const lines = (...l: string[]) => l.map((x) => `${x}\r\n`).join("");

  it("asks for one packet size, no silence gaps and no loudness number", () => {
    const sdp = lines(
      "a=extmap:1 urn:ietf:params:rtp-hdrext:ssrc-audio-level vad=on",
      "a=extmap:2 urn:ietf:params:rtp-hdrext:sdes:mid",
      "a=rtpmap:111 opus/48000/2",
      "a=fmtp:111 minptime=10;usedtx=1;useinbandfec=1",
      "a=rtpmap:96 VP8/90000",
    );
    expect(evenVoice(sdp)).toBe(
      lines(
        "a=extmap:2 urn:ietf:params:rtp-hdrext:sdes:mid",
        "a=rtpmap:111 opus/48000/2",
        "a=fmtp:111 minptime=10;useinbandfec=1;cbr=1;usedtx=0",
        "a=rtpmap:96 VP8/90000",
      ),
    );
  });

  it("adds the settings when there were none, and leaves other text alone", () => {
    expect(evenVoice(lines("a=rtpmap:109 opus/48000/2", "a=x"))).toBe(
      lines("a=rtpmap:109 opus/48000/2", "a=fmtp:109 cbr=1;usedtx=0", "a=x"),
    );
    expect(evenVoice("sdp")).toBe("sdp");
  });
});
