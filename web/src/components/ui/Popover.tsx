"use client";

import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";

// Whether the person is on the keyboard just now: only then do menus show a focus ring.
let byKeyboard = false;
if (typeof document !== "undefined") {
  document.addEventListener("keydown", () => (byKeyboard = true), true);
  document.addEventListener("pointerdown", () => (byKeyboard = false), true);
}

/**
 * A small menu of buttons. Takes focus when it opens; Escape or a press outside
 * closes it, and focus goes back to where it was.
 */
export function Popover({
  label,
  className,
  onClose,
  onPlace,
  children,
}: {
  label: string;
  className: string;
  onClose: () => void;
  /** Positions the menu before it is painted. */
  onPlace?: (el: HTMLDivElement) => void;
  children: ReactNode;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const [opener] = useState(() => document.activeElement as HTMLElement | null);
  const close = useRef(onClose);
  useEffect(() => {
    close.current = onClose;
  });

  const [pointer, setPointer] = useState(() => !byKeyboard);
  useLayoutEffect(() => {
    if (ref.current) onPlace?.(ref.current);
  });

  useEffect(() => {
    // focusVisible is not everywhere yet; data-pointer covers the rest.
    const focus = (el: HTMLElement | null | undefined) =>
      el?.focus({ preventScroll: true, focusVisible: byKeyboard } as FocusOptions);
    focus(ref.current?.querySelector("button"));
    const outside = (e: Event) => {
      const target = e.target as Element;
      // The button that opened a menu closes it itself.
      if (!ref.current?.contains(target) && !target.closest?.('[aria-expanded="true"]')) close.current();
    };
    const escape = (e: KeyboardEvent) => {
      if (e.key === "Escape") close.current();
    };
    document.addEventListener("pointerdown", outside);
    document.addEventListener("keydown", escape);
    return () => {
      document.removeEventListener("pointerdown", outside);
      document.removeEventListener("keydown", escape);
      // Focus was inside the menu that just went away.
      if (document.activeElement === document.body) focus(opener);
    };
  }, [opener]);

  return (
    <div
      ref={ref}
      className={`popover ${className}`}
      role="group"
      aria-label={label}
      data-pointer={pointer || undefined}
      onKeyDown={() => setPointer(false)}
    >
      {children}
    </div>
  );
}
