import { connection } from "next/server";
import { AuthPage } from "../../../features/account/auth-page";
import { SignUpForm } from "../../../features/account/auth-forms";

export const metadata = { title: "Create account – Dearo" };

export default async function SignUpPage() {
  await connection();
  return <AuthPage title="Start your journal."><SignUpForm siteKey={process.env.TURNSTILE_SITE_KEY?.trim() || undefined} /></AuthPage>;
}
