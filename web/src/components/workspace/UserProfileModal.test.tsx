// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import * as actions from "@/app/app/actions";
import * as messageActions from "@/app/app/messages/actions";
import { UserProfileModal } from "./UserProfileModal";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const push = vi.fn();
vi.mock("next/navigation", () => ({ useRouter: () => ({ push }) }));

const button = (root: HTMLElement, label: string) =>
  [...root.querySelectorAll("button")].find((b) => b.textContent?.trim() === label) as HTMLButtonElement;

describe("UserProfileModal Component", () => {
  let container: HTMLDivElement;
  let root: Root;

  const mockUser = {
    id: "uuid-1234",
    username: "aanya",
    displayName: "Aanya Sharma",
    bio: "Exploring slow technology",
    avatarUrl: null,
    isFollowing: false,
  };

  beforeEach(() => {
    container = document.createElement("div");
    document.body.append(container);
    root = createRoot(container);
  });

  afterEach(() => {
    act(() => root.unmount());
    container.remove();
    vi.restoreAllMocks();
    push.mockClear();
  });

  it("renders accessible dialog semantics and no inline styles", () => {
    const html = renderToStaticMarkup(
      <UserProfileModal user={mockUser} isOpen={true} onClose={vi.fn()} />,
    );
    expect(html).toContain('role="dialog"');
    expect(html).toContain('aria-modal="true"');
    expect(html).toContain('aria-labelledby="profile-modal-name"');
    expect(html).not.toMatch(/\sstyle="/);
  });

  it("displays public profile information and isolates private data", () => {
    const html = renderToStaticMarkup(
      <UserProfileModal user={mockUser} isOpen={true} onClose={vi.fn()} />,
    );
    expect(html).toContain("Aanya Sharma");
    expect(html).toContain("@aanya");
    expect(html).toContain("Exploring slow technology");
    // Ensure email is completely absent
    expect(html).not.toContain("email");
    expect(html).not.toContain("@example.com");
  });

  it("dismisses on Escape key", () => {
    const handleClose = vi.fn();
    act(() => {
      root.render(
        <UserProfileModal user={mockUser} isOpen={true} onClose={handleClose} />,
      );
    });

    act(() => {
      window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape" }));
    });

    expect(handleClose).toHaveBeenCalledTimes(1);
  });

  it("dismisses on outside pointerdown", () => {
    const handleClose = vi.fn();
    act(() => {
      root.render(
        <UserProfileModal user={mockUser} isOpen={true} onClose={handleClose} />,
      );
    });

    act(() => {
      window.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true }));
    });

    expect(handleClose).toHaveBeenCalledTimes(1);
  });

  it("toggles follow state and prevents duplicate clicks while pending", async () => {
    let resolveFollow: (val: { ok: true }) => void;
    const followPromise = new Promise<{ ok: true }>((resolve) => {
      resolveFollow = resolve;
    });

    const followSpy = vi
      .spyOn(actions, "followUserAction")
      .mockImplementation(() => followPromise);

    act(() => {
      root.render(
        <UserProfileModal user={mockUser} isOpen={true} onClose={vi.fn()} />,
      );
    });

    const button = container.querySelector("button.btn-follow") as HTMLButtonElement;
    expect(button).not.toBeNull();
    expect(button.textContent).toContain("Add to orbit");

    // Click Follow
    act(() => {
      button.click();
    });

    // Should optimistically change text and be disabled while pending
    expect(button.disabled).toBe(true);
    expect(followSpy).toHaveBeenCalledTimes(1);
    expect(followSpy).toHaveBeenCalledWith("aanya");

    // Second click while pending must be ignored
    act(() => {
      button.click();
    });
    expect(followSpy).toHaveBeenCalledTimes(1);

    // Resolve follow mutation
    await act(async () => {
      resolveFollow!({ ok: true });
    });

    expect(button.disabled).toBe(false);
    expect(button.textContent).toContain("You orbit");
  });

  it("rolls back optimistic follow update on failure", async () => {
    vi.spyOn(actions, "followUserAction").mockResolvedValue({
      ok: false,
      message: "Too many orbit changes. Wait a minute and try again.",
    });

    act(() => {
      root.render(
        <UserProfileModal user={mockUser} isOpen={true} onClose={vi.fn()} />,
      );
    });

    const button = container.querySelector("button.btn-follow") as HTMLButtonElement;

    await act(async () => {
      button.click();
    });

    // Rolled back to Follow
    expect(button.textContent).toContain("Add to orbit");
    expect(container.textContent).toContain("Too many orbit changes");
  });

  it("Message opens the direct conversation and closes the modal", async () => {
    const open = vi.spyOn(messageActions, "getOrCreateDirectConversationAction").mockResolvedValue({
      ok: true,
      created: true,
      conversation: { id: "33333333-3333-4333-8333-333333333333" } as never,
    });
    const onClose = vi.fn();
    act(() => root.render(<UserProfileModal user={mockUser} isOpen={true} onClose={onClose} />));

    await act(async () => button(container, "Message").click());

    expect(open).toHaveBeenCalledWith("aanya");
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(push).toHaveBeenCalledWith("/app/c/33333333-3333-4333-8333-333333333333");
  });

  it("Message shows the API error and stays open", async () => {
    vi.spyOn(messageActions, "getOrCreateDirectConversationAction").mockResolvedValue({
      ok: false,
      message: "You can't message this person.",
    });
    const onClose = vi.fn();
    act(() => root.render(<UserProfileModal user={mockUser} isOpen={true} onClose={onClose} />));

    await act(async () => button(container, "Message").click());

    expect(container.textContent).toContain("You can't message this person.");
    expect(onClose).not.toHaveBeenCalled();
    expect(push).not.toHaveBeenCalled();
  });

  it("Block asks for confirmation first, then blocks", async () => {
    const block = vi.spyOn(messageActions, "blockUserAction").mockResolvedValue({ ok: true });
    act(() => root.render(<UserProfileModal user={mockUser} isOpen={true} onClose={vi.fn()} />));

    act(() => button(container, "Block").click());
    expect(block).not.toHaveBeenCalled();
    expect(container.textContent).toContain("Block @aanya?");

    act(() => button(container, "Cancel").click());
    expect(container.textContent).not.toContain("Block @aanya?");

    act(() => button(container, "Block").click());
    await act(async () => button(container.querySelector(".profile-confirm")!, "Block").click());

    expect(block).toHaveBeenCalledWith("aanya");
    expect(container.textContent).toContain("@aanya is blocked.");
    expect(button(container, "Message")).toBeUndefined();
  });

  it("hides Message and Block on your own profile", () => {
    act(() => root.render(<UserProfileModal user={mockUser} isOpen={true} onClose={vi.fn()} isCurrentUser />));
    expect(button(container, "Message")).toBeUndefined();
    expect(button(container, "Block")).toBeUndefined();
  });
});
