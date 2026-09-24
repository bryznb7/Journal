import { SignUp } from "@clerk/nextjs";

export default function SignUpPage() {
  return (
    <main className="auth-page">
      <div className="auth-intro">
        <a className="auth-brand" href="/">Daybook</a>
        <h1>Start your Daybook.</h1>
        <p>A quiet place for the days that become your story.</p>
      </div>
      <div className="auth-form"><SignUp routing="path" path="/sign-up" /></div>
    </main>
  );
}
