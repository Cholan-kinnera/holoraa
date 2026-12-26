import { describe, expect, it } from "vitest";

import { parseTheme, themeCookie } from "./theme";

describe("theme cookie", () => {
  it("accepts only the known themes", () => {
    expect(parseTheme("light")).toBe("light");
    expect(parseTheme("black")).toBe("black");
    for (const bad of [undefined, "", "LIGHT", 'light"><script>']) expect(parseTheme(bad)).toBe("midnight");
  });

  it("lasts a year on the whole site", () => {
    expect(themeCookie("black")).toBe("holoraa_theme=black; Path=/; Max-Age=31536000; SameSite=Lax");
  });
});
