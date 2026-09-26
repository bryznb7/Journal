import type { ReactNode } from "react";

export function AuthPage({ title, children }: { title: string; children: ReactNode }) {
  return <main className="auth-page">
    <div className="auth-intro">
      <a className="auth-brand" href="/">Daybook</a>
      <h1>{title}</h1>
      <p>Your journal, thoughts, and plans are here when you are.</p>
    </div>
    <div className="auth-form">{children}</div>
  </main>;
}
