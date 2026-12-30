import Link from "next/link";
import { thoughtsHref, type ThoughtFilters } from "./thought-view";
import styles from "./thought-editor.module.css";

export function ThoughtMissing({ filters }: { filters: ThoughtFilters }) {
  return <section className={`leaf ${styles.leaf} ${styles.missing}`} aria-labelledby="thought-leaf-title">
    <h2 id="thought-leaf-title" tabIndex={-1} className={styles.missingTitle}>Thought not found.</h2>
    <p className={styles.missingText}>It may have been deleted, or the link is not quite right.</p>
    <div className={styles.missingActions}>
      <Link className="button-link primary" href={thoughtsHref("/thoughts", filters)}>Back to thoughts</Link>
      <Link className="button-link secondary" href="/thoughts/new">New thought</Link>
    </div>
  </section>;
}
