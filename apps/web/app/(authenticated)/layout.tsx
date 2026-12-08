import type { ReactNode } from "react";
import { AppShell } from "../../components/app-shell";
import { localDateString } from "../../lib/dates";

export default function AuthenticatedLayout({ children }: Readonly<{ children: ReactNode }>) {
  return <AppShell today={localDateString()}>{children}</AppShell>;
}
