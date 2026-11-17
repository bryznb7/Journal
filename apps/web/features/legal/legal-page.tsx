import type { ReactNode } from "react";
import { PublicShell } from "../landing/public-shell";

export const CONTACT_FALLBACK = "Contact details have not been set up for this installation yet.";

// email undefined leaves out the contact section (Help renders its own); null shows the fallback.
export function LegalPage({ title, lede, email, effective, draft, children }: {
  title: string; lede?: string; email?: string | null; effective?: string; draft?: boolean; children?: ReactNode;
}) {
  return <PublicShell>
    <article className="public-legal">
      <h1 className="public-h1">{title}</h1>
      {(lede ?? effective) && <p className="public-lede">{lede ?? `Effective ${effective}`}</p>}
      {draft && <p role="note" className="legal-draft">Draft, pending legal review. Not yet in effect.</p>}
      {children}
      {email !== undefined && <section aria-labelledby="contact">
        <h2 id="contact">Contact</h2>
        {email
          ? <p>Questions or requests about your data or these terms go to <a href={`mailto:${email}`}>{email}</a>.</p>
          : <p>{CONTACT_FALLBACK}</p>}
      </section>}
    </article>
  </PublicShell>;
}
