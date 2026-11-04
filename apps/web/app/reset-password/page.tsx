import { AuthPage } from "../../features/account/auth-page";
import { ResetPasswordForm } from "../../features/account/auth-forms";

export const metadata = { title: "Choose a new password – Daybook" };

export default function ResetPasswordPage() {
  return <AuthPage title="Start again securely."><ResetPasswordForm /></AuthPage>;
}
