import styles from "./shell-skeleton.module.css";

export type SkeletonKind = "home" | "journal" | "page";

export function skeletonKind(pathname: string): SkeletonKind {
  if (pathname === "/dashboard") return "home";
  if (pathname === "/journal" || pathname.startsWith("/journal/")) return "journal";
  return "page";
}

function Leaf({ day }: { day: boolean }) {
  return <div className={`leaf leaf-perforated ${styles.leaf}`}>
    {day ? <>
      <span className={`${styles.bar} ${styles.corner}`} />
      <span className={styles.date}><span className={styles.numeral} /><span className={styles.meta}><span className={styles.bar} /><span className={`${styles.bar} ${styles.short}`} /></span></span>
      <span className={`${styles.bar} ${styles.question}`} />
    </> : <>
      <span className={`${styles.bar} ${styles.corner}`} />
      <span className={`${styles.bar} ${styles.question}`} />
    </>}
    <span className={styles.rules} />
  </div>;
}

export function ShellSkeleton({ pathname }: { pathname: string }) {
  const kind = skeletonKind(pathname);
  return <>
    <p className="visually-hidden" role="status">Opening Nowment…</p>
    <div className={styles.skeleton} data-kind={kind} aria-hidden="true">
      {kind === "home" && <div className={styles.home}><div className={styles.grid}><Leaf day /><div className={`leaf ${styles.rail}`} /></div></div>}
      {kind === "journal" && <><div className={styles.nav}><span className={styles.pill} /><span className={styles.pill} /></div><Leaf day /></>}
      {kind === "page" && <><div className={styles.head}><span className={`${styles.bar} ${styles.title}`} /><span className={`${styles.bar} ${styles.sub}`} /></div><Leaf day={false} /></>}
    </div>
  </>;
}
