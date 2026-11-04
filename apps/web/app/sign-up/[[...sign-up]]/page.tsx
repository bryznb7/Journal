import { AuthPage } from "../../../features/account/auth-page";
import { SignUpForm } from "../../../features/account/auth-forms";

export const metadata = { title: "Create account – Daybook" };

export default function SignUpPage() {
  return <AuthPage title="Start your Daybook."><SignUpForm /></AuthPage>;
}
