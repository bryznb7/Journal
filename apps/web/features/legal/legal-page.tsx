import type { ReactNode } from "react";
import { PublicShell } from "../landing/public-shell";
import styles from "./legal-page.module.css";

export const CONTACT_FALLBACK = "Contact details have not been set up for this installation yet.";

export function LegalPage({ title, lede, email, effective, draft, children }: {
  title: string; lede?: string; email?: string | null; effective?: string; draft?: boolean; children?: ReactNode;
}) {
  return <PublicShell>
    <div className={styles.page}>
      <div className="leaf-stack">
        <article className={`leaf leaf-perforated ${styles.leaf}`}>
          <h1 className={styles.title}>{title}</h1>
          {(lede ?? effective) && <p className={styles.lede}>{lede ?? `Effective ${effective}`}</p>}
          {draft && <p role="note" className={styles.draft}><span className={styles.draftMark} aria-hidden="true" />Draft, pending legal review. Not yet in effect.</p>}
          <div className={styles.body}>
            {children}
            {email !== undefined && <section aria-labelledby="contact">
              <h2 id="contact">Contact</h2>
              {email
                ? <p>Questions or requests about your data or these terms go to <a href={`mailto:${email}`}>{email}</a>.</p>
                : <p>{CONTACT_FALLBACK}</p>}
            </section>}
          </div>
        </article>
      </div>
    </div>
  </PublicShell>;
}
