import type { ReactNode } from "react";
import { PublicShell } from "../landing/public-shell";

// Plain-language draft; have it reviewed for the owner's jurisdiction before a public launch.
const LEGAL_UPDATED = "Last updated 6 November 2026";

export function LegalPage({ title, email, children }: { title: string; email: string | null; children?: ReactNode }) {
  return <PublicShell>
    <article className="public-legal">
      <h1 className="public-h1">{title}</h1>
      <p className="public-lede">{LEGAL_UPDATED}</p>
      {children}
      <section aria-labelledby="contact">
        <h2 id="contact">Contact</h2>
        {email
          ? <p>Questions or requests about your data or these terms go to <a href={`mailto:${email}`}>{email}</a>.</p>
          : <p>Contact details have not been set up for this installation yet.</p>}
      </section>
    </article>
  </PublicShell>;
}
