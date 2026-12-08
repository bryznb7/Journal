import Link from "next/link";
import { PublicShell } from "../landing/public-shell";
import styles from "./not-found-view.module.css";

export function NotFoundView({ signedIn }: { signedIn: boolean }) {
  return <PublicShell>
    <div className={styles.page}>
      <div className="leaf-stack">
        <section className={`leaf leaf-perforated ${styles.leaf}`} aria-labelledby="not-found-title">
          <h1 id="not-found-title" className={styles.title}>Page not found.</h1>
          <p className={styles.lede}>This page doesn’t exist or has moved.</p>
          <div className={styles.actions}>
            {signedIn && <Link className="button-link primary" href="/dashboard">Go to dashboard</Link>}
            <Link className={`button-link ${signedIn ? "secondary" : "primary"}`} href="/">Back to home</Link>
          </div>
        </section>
      </div>
    </div>
  </PublicShell>;
}
