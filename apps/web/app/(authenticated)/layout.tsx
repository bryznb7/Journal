import type { ReactNode } from "react";
import { AppShell } from "../../components/app-shell";

export default function AuthenticatedLayout({ children }: Readonly<{ children: ReactNode }>) {
  const signInUrl = process.env.CLERK_SIGN_IN_URL;
  const userProfileUrl = process.env.CLERK_USER_PROFILE_URL;

  if (!process.env.CLERK_PUBLISHABLE_KEY || !signInUrl || !userProfileUrl) {
    return <main className="configuration-error" role="alert">Daybook sign-in is not configured.</main>;
  }

  return <AppShell signInUrl={signInUrl} userProfileUrl={userProfileUrl}>{children}</AppShell>;
}
