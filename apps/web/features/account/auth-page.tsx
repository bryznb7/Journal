import type { ReactNode } from "react";
import { PublicShell } from "../landing/public-shell";

export function AuthPage({ title, children }: { title: string; children: ReactNode }) {
  return <PublicShell>
    <section className="public-auth">
      <div>
        <h1 className="public-h1" tabIndex={-1}>{title}</h1>
        <p className="public-lede">Your journal, thoughts, and plans are here when you are.</p>
      </div>
      <div className="public-auth-form">{children}</div>
    </section>
  </PublicShell>;
}
