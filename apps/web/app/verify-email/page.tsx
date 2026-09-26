import { AuthPage } from "../../features/account/auth-page";
import { VerifyEmailForm } from "../../features/account/auth-forms";

export default function VerifyEmailPage() {
  return <AuthPage title="Confirm your email."><VerifyEmailForm /></AuthPage>;
}
