"use client";

import { useEffect, useRef, type ReactNode, type RefObject } from "react";

export function PageHeading({
  children,
  className,
  id,
  focusTarget
}: {
  children: ReactNode;
  className?: string;
  id?: string;
  focusTarget?: RefObject<HTMLElement | null>;
}) {
  const heading = useRef<HTMLHeadingElement>(null);

  useEffect(() => {
    (focusTarget?.current ?? heading.current)?.focus();
  }, [focusTarget]);

  return <h1 ref={heading} id={id} className={className} tabIndex={-1}>{children}</h1>;
}
