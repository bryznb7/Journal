import { connection } from "next/server";
import { AuthPage } from "../../../features/account/auth-page";
import { SignUpForm } from "../../../features/account/auth-forms";

export const metadata = { title: "Create account – Daybook" };

// connection() makes the page dynamic, so the site key is read from the environment on every request.
export default async function SignUpPage() {
  await connection();
  return <AuthPage title="Start your Daybook."><SignUpForm siteKey={process.env.TURNSTILE_SITE_KEY?.trim() || undefined} /></AuthPage>;
}
