import { connection } from "next/server";
import { AuthPage } from "../../features/account/auth-page";
import { ForgotPasswordForm } from "../../features/account/auth-forms";

export const metadata = { title: "Reset password – Nowment" };

export default async function ForgotPasswordPage() {
  await connection();
  return <AuthPage><ForgotPasswordForm siteKey={process.env.TURNSTILE_SITE_KEY?.trim() || undefined} /></AuthPage>;
}
