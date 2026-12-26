"use client";

import { useEffect, useRef, useState, type ReactNode } from "react";

/**
 * A small menu of buttons. Takes focus when it opens; Escape or a press outside
 * closes it, and focus goes back to where it was.
 */
export function Popover({
  label,
  className,
  onClose,
  children,
}: {
  label: string;
  className: string;
  onClose: () => void;
  children: ReactNode;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const [opener] = useState(() => document.activeElement as HTMLElement | null);
  const close = useRef(onClose);
  useEffect(() => {
    close.current = onClose;
  });

  useEffect(() => {
    ref.current?.querySelector("button")?.focus();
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
      if (document.activeElement === document.body) opener?.focus({ preventScroll: true });
    };
  }, [opener]);

  return (
    <div ref={ref} className={`popover ${className}`} role="group" aria-label={label}>
      {children}
    </div>
  );
}
