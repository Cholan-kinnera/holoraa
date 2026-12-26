// @vitest-environment jsdom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { describe, expect, it, vi } from "vitest";

import { ShellFrame } from "./ShellFrame";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const path = vi.hoisted(() => ({ value: "/app" }));
vi.mock("next/navigation", () => ({ usePathname: () => path.value }));

function shellClass(pathname: string): string {
  path.value = pathname;
  const container = document.createElement("div");
  const root = createRoot(container);
  act(() => {
    root.render(
      <ShellFrame nav={<nav />} sidebar={<p>Side</p>} account={<span />}>
        <p>Main</p>
      </ShellFrame>,
    );
  });
  const name = container.querySelector(".shell")!.className;
  act(() => root.unmount());
  return name;
}

describe("ShellFrame", () => {
  it("marks only the chat list as home, which small screens show instead of the page", () => {
    expect(shellClass("/app")).toContain("shell--home");
    expect(shellClass("/app/requests")).not.toContain("shell--home");
  });
});
