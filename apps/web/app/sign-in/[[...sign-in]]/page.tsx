import { SignIn } from "@clerk/nextjs";

export default function SignInPage() {
  return (
    <main className="auth-page">
      <div className="auth-intro">
        <a className="auth-brand" href="/">Daybook</a>
        <h1>Write a better tomorrow.</h1>
        <p>Your journal, thoughts, and plans are here when you are.</p>
      </div>
      <div className="auth-form"><SignIn routing="path" path="/sign-in" /></div>
    </main>
  );
}
