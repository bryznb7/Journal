import { connection } from "next/server";
import { AuthPage } from "../../../features/account/auth-page";
import { SignInForm } from "../../../features/account/auth-forms";

export const metadata = { title: "Sign in – Daybook" };

// connection() makes the page dynamic, so the site key is read from the environment on every request.
export default async function SignInPage() {
  await connection();
  return <AuthPage title="Write a better tomorrow."><SignInForm siteKey={process.env.TURNSTILE_SITE_KEY?.trim() || undefined} /></AuthPage>;
}
