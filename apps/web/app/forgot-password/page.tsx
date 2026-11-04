import { AuthPage } from "../../features/account/auth-page";
import { ForgotPasswordForm } from "../../features/account/auth-forms";

export const metadata = { title: "Reset password – Daybook" };

export default function ForgotPasswordPage() {
  return <AuthPage title="Find your way back."><ForgotPasswordForm /></AuthPage>;
}
