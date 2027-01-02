"use client";

import Link from "next/link";
import { useAnimate } from "motion/react";
import type { ComponentProps, PointerEvent, ReactNode } from "react";

import { prefersReducedMotion } from "@/lib/motion";

type ButtonLinkProps = Omit<ComponentProps<typeof Link>, "className"> & {
  variant?: "primary" | "ghost";
  className?: string;
  children: ReactNode;
};

/** How far the primary button leans towards the pointer: a share of the distance from its centre. */
const PULL = 0.18;

/**
 * A real link styled as a button: every CTA navigates somewhere. With a mouse,
 * the primary one leans towards the pointer. Press feedback is in landing.css.
 */
export function ButtonLink({ variant = "primary", className, children, ...rest }: ButtonLinkProps) {
  const classes = ["btn", `btn--${variant}`, className].filter(Boolean).join(" ");
  const [scope, animate] = useAnimate<HTMLSpanElement>();

  const lean = (event: PointerEvent, pull: number) => {
    if (variant !== "primary" || event.pointerType !== "mouse" || prefersReducedMotion()) return;
    // The outer wrapper never moves, so its box is the button's resting place.
    const box = event.currentTarget.getBoundingClientRect();
    const x = (event.clientX - box.x - box.width / 2) * pull;
    const y = (event.clientY - box.y - box.height / 2) * pull;
    animate(scope.current, { x, y }, { type: "spring", stiffness: 260, damping: 20 });
  };

  return (
    <span className="btn-wrap" onPointerMove={(e) => lean(e, PULL)} onPointerLeave={(e) => lean(e, 0)}>
      <span ref={scope} className="btn-wrap">
        <Link className={classes} {...rest}>
          {children}
        </Link>
      </span>
    </span>
  );
}
