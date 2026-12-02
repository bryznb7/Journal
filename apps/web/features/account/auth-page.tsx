import type { ReactNode } from "react";
import { PublicShell } from "../landing/public-shell";
import { AuthHead } from "./auth-forms";
import styles from "./auth-page.module.css";

export function AuthPage({ title, lede, children }: { title?: string; lede?: string; children: ReactNode }) {
  return <PublicShell accountLinks={false}>
    <div className={styles.column}>
      <div className="leaf-stack">
        <section className={`leaf leaf-perforated ${styles.leaf}`} aria-labelledby="auth-title">
          {title && <AuthHead title={title} lede={lede} />}
          {children}
        </section>
      </div>
    </div>
  </PublicShell>;
}
