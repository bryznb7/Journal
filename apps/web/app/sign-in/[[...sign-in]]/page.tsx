import { AuthPage } from "../../../features/account/auth-page";
import { SignInForm } from "../../../features/account/auth-forms";

export const metadata = { title: "Sign in – Daybook" };

export default function SignInPage() {
  return <AuthPage title="Write a better tomorrow."><SignInForm /></AuthPage>;
}
