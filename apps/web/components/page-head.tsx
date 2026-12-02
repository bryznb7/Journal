import type { ReactNode } from "react";
import type { Section } from "./icons";
import { PageHeading } from "./page-heading";
import styles from "./page-head.module.css";

export function PageHead({ section, title, sub, children }: { section?: Section; title: string; sub: string; children?: ReactNode }) {
  return (
    <div className={`page-bar ${styles.head}`} data-section={section}>
      <div className="page-title"><PageHeading className={styles.title}>{section && <span className={styles.sectionMark} aria-hidden="true" />}{title}</PageHeading><p className={`sub ${styles.sub}`}>{sub}</p></div>
      {children}
    </div>
  );
}
