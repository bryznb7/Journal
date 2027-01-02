"use client";

import Link from "next/link";
import { useContext, type ComponentProps } from "react";
import { ShellContext } from "./app-shell";

type Props = Omit<ComponentProps<typeof Link>, "href" | "prefetch" | "onNavigate"> & { href: string; atOnce?: boolean; hrefNow?(): string };

export function PageLink({ atOnce = false, hrefNow, ...props }: Props) {
  const shell = useContext(ShellContext);
  return <Link {...props} prefetch={atOnce && shell?.pagesAhead ? true : null} onNavigate={(event) => {
    if (shell?.pages.tap(props.href, hrefNow?.())) event.preventDefault();
  }} />;
}
