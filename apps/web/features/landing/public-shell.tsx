import type { ReactNode } from "react";
import Link from "next/link";
import { brandMark } from "../../components/icons";
import styles from "./public-shell.module.css";
import { ThemeToggle } from "./theme-toggle";

export function PublicShell({ children, accountLinks = true }: { children: ReactNode; accountLinks?: boolean }) {
  return <div className={styles.page}>
    <header className={styles.bar}>
      <div className={`${styles.wrap} ${styles.barInner}`}>
        <Link className={styles.brand} href="/"><span aria-hidden="true">{brandMark}</span><span>Nowment</span></Link>
        {accountLinks && <nav aria-label="Account" className={styles.nav}>
          <Link className={`plain ${styles.signIn}`} href="/sign-in">Sign in</Link>
          <Link className={`button-link secondary ${styles.create}`} href="/sign-up">Create account</Link>
        </nav>}
      </div>
    </header>
    <main className={`${styles.wrap} ${styles.main}`}>{children}</main>
    <footer className={styles.footer}>
      <div className={`${styles.wrap} ${styles.footerInner}`}>
        <div className={styles.footerBrand}><span aria-hidden="true">{brandMark}</span><span>Nowment</span></div>
        <p className={styles.note}>A private daily journal.</p>
        <nav aria-label="Legal" className={styles.links}><a className={styles.link} href="/help">Help</a><a className={styles.link} href="/privacy">Privacy</a><a className={styles.link} href="/terms">Terms</a></nav>
        <ThemeToggle />
        <p className={styles.copy}>© {new Date().getFullYear()} Nowment</p>
      </div>
    </footer>
  </div>;
}
