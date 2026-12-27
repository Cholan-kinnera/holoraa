import { describe, expect, it } from "vitest";

import { chatName, noticeText } from "./look";

const peer = { id: "p", username: "ben", displayName: "Ben Look" } as Parameters<typeof chatName>[0]["peer"];
const notice = (kind: "theme" | "nickname", value: string) => ({ id: "n", userId: "u", kind, value, createdAt: "2026-12-27T10:00:00Z" });
const names = { name: "Benny", ownName: "Ben Look" };

describe("chat names and notices", () => {
  it("prefers the nickname, then the name, then the username", () => {
    expect(chatName({ nickname: "Benny", peer })).toBe("Benny");
    expect(chatName({ nickname: "", peer })).toBe("Ben Look");
    expect(chatName({ peer: { ...peer, displayName: null } })).toBe("ben");
  });

  it("says who changed what, from each side", () => {
    expect(noticeText(notice("nickname", "Benny"), true, names)).toBe("You set Ben Look’s nickname to Benny");
    expect(noticeText(notice("nickname", "Annie"), false, names)).toBe("Benny set your nickname to Annie");
    expect(noticeText(notice("nickname", ""), false, names)).toBe("Benny removed your nickname");
    expect(noticeText(notice("theme", "forest"), false, names)).toBe("Benny changed the theme to Forest");
  });
});
