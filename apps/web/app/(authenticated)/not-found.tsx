import Link from "next/link";
import { PageHeading } from "../../components/page-heading";
import styles from "../not-found.module.css";

export default function AppNotFound() {
  return <>
    <title>Page not found – Dearo</title>
    <div className={styles.page}>
      <section className={`leaf leaf-perforated ${styles.leaf}`} aria-labelledby="not-found-title">
        <PageHeading id="not-found-title" className={styles.title}>Page not found.</PageHeading>
        <p className={styles.lede}>This page doesn’t exist or has moved.</p>
        <div className={styles.actions}>
          <Link className="button-link primary" href="/dashboard">Go to Home</Link>
          <Link className="button-link secondary" href="/journal">Open today’s page</Link>
        </div>
      </section>
    </div>
  </>;
}
