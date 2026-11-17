import { connection } from "next/server";
import { AuthPage } from "../../features/account/auth-page";
import { ForgotPasswordForm } from "../../features/account/auth-forms";

export const metadata = { title: "Reset password – Daybook" };

// connection() makes the page dynamic, so the site key is read from the environment on every request.
export default async function ForgotPasswordPage() {
  await connection();
  return <AuthPage title="Find your way back."><ForgotPasswordForm siteKey={process.env.TURNSTILE_SITE_KEY?.trim() || undefined} /></AuthPage>;
}
