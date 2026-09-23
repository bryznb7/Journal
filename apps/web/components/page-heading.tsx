"use client";

import { useEffect, useRef, type ReactNode, type RefObject } from "react";

export function PageHeading({
  children,
  focusTarget
}: {
  children: ReactNode;
  focusTarget?: RefObject<HTMLElement | null>;
}) {
  const heading = useRef<HTMLHeadingElement>(null);

  useEffect(() => {
    (focusTarget?.current ?? heading.current)?.focus();
  }, [focusTarget]);

  return <h1 ref={heading} tabIndex={-1}>{children}</h1>;
}
