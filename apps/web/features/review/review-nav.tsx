import Link from "next/link";
import type { ReactNode } from "react";
import { icons } from "../../components/icons";
import styles from "./review.module.css";

export function ReviewNav({ period, year, currentYear }: { period: "week" | "year"; year: number; currentYear: number }) {
  return (
    <div className={styles.controls}>
      <nav className={styles.switch} aria-label="Review period">
        <Link className={styles.switchItem} href="/week" aria-current={period === "week" ? "page" : undefined}>Week</Link>
        <Link className={styles.switchItem} href={`/year/${currentYear}`} aria-current={period === "year" ? (year === currentYear ? "page" : "true") : undefined}>Year</Link>
      </nav>
      {period === "year" && (
        <nav className={styles.stepper} aria-label="Other years">
          <Link className={`button-link secondary ${styles.step}`} href={`/year/${year - 1}`}>{icons.left}Previous year</Link>
          {year < currentYear
            ? <Link className={`button-link secondary ${styles.step}`} href={`/year/${year + 1}`}>Next year{icons.right}</Link>
            : <button type="button" className={`secondary ${styles.step} ${styles.notYet}`} aria-disabled="true">Next year<span className="visually-hidden">, not yet</span>{icons.right}</button>}
        </nav>
      )}
    </div>
  );
}

export function Proof({ href, children }: { href: string; children: ReactNode }) {
  return <Link className={styles.proof} href={href}>{children}</Link>;
}

export function ReviewError({ message, retry }: { message: string; retry: () => void }) {
  return <div className={styles.error} role="alert"><p>{message}</p><button type="button" className="secondary" onClick={retry}>Retry</button></div>;
}

export function ReviewLoading({ children }: { children: ReactNode }) {
  return <p role="status" className={styles.loading}>{children}</p>;
}
