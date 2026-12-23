import styles from "./site-notice.module.css";

export const NOTICE_MAX = 280;

export function noticeText(value: string | undefined): string | null {
  const line = Array.from((value ?? "").replace(/\s+/g, " ").trim());
  if (line.length === 0) return null;
  return line.length > NOTICE_MAX ? `${line.slice(0, NOTICE_MAX - 1).join("")}…` : line.join("");
}

export function SiteNotice({ text }: { text: string | null }) {
  return text === null ? null : <p className={styles.notice} role="status">{text}</p>;
}
