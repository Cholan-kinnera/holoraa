import { describe, expect, it } from "vitest";

import { lockFile, unlockFile } from "./file";

const file = new Uint8Array(20_000).map((_, i) => i % 251);

describe("locked files", () => {
  it("come back exactly, including an empty one", async () => {
    for (const f of [file, new Uint8Array(0)]) {
      const { key, locked } = await lockFile(f);
      expect(await unlockFile(locked, key)).toEqual(f);
    }
  });

  it("use a new key each time and hide the exact size", async () => {
    const [a, b] = [await lockFile(file), await lockFile(file.slice(0, 19_000))];
    expect(a.key).not.toBe(b.key);
    expect(a.locked.length).toBe(b.locked.length);
  });

  it("refuse a wrong key, a changed byte and a cut file", async () => {
    const { key, locked } = await lockFile(file);
    await expect(unlockFile(locked, (await lockFile(file)).key)).rejects.toThrow();
    await expect(unlockFile(locked, "short")).rejects.toThrow();
    const changed = locked.slice();
    changed[5_000]! ^= 1;
    await expect(unlockFile(changed, key)).rejects.toThrow();
    await expect(unlockFile(locked.slice(0, -1), key)).rejects.toThrow();
    await expect(unlockFile(new Uint8Array(3), key)).rejects.toThrow();
  });
});
