import { connection } from "next/server";
import { AuthPage } from "../../features/account/auth-page";
import { VerifyEmailForm } from "../../features/account/auth-forms";

export const metadata = { title: "Confirm your email – Daybook" };

// connection() makes the page dynamic, so the site key is read from the environment on every request.
export default async function VerifyEmailPage() {
  await connection();
  return <AuthPage title="Confirm your email."><VerifyEmailForm siteKey={process.env.TURNSTILE_SITE_KEY?.trim() || undefined} /></AuthPage>;
}
