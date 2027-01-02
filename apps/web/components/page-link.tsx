"use client";

import Link from "next/link";
import { useContext, type ComponentProps } from "react";
import { ShellContext } from "./app-shell";

type Props = Omit<ComponentProps<typeof Link>, "href" | "prefetch" | "onNavigate"> & { href: string; atOnce?: boolean; hrefNow?(): string };

export function PageLink({ atOnce = false, hrefNow, ...props }: Props) {
  const shell = useContext(ShellContext);
  const ahead = atOnce && !!shell?.pagesAhead;
  return <Link {...props} prefetch={ahead ? true : null} onNavigate={(event) => {
    if (shell?.pages.tap(props.href, atOnce, hrefNow?.())) event.preventDefault();
  }} />;
}
