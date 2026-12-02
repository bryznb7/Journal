"use client";

import { useClientValue } from "../../components/use-client-value";
import { addDays } from "../../lib/activity";
import { localDateString } from "../../lib/dates";
import { weekdayName } from "../../lib/review";
import styles from "./mockups.module.css";

const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
const MS_DAY = 86_400_000;

export function describeDay(iso: string) {
  const [year, month, day] = iso.split("-").map(Number);
  const time = Date.UTC(year, month - 1, day);
  const weekday = new Date(time).getUTCDay();
  const thursday = time + (4 - (weekday || 7)) * MS_DAY;
  const thursdayYear = new Date(thursday).getUTCFullYear();
  const week = Math.floor((thursday - Date.UTC(thursdayYear, 0, 1)) / MS_DAY / 7) + 1;
  return { day, weekday: weekdayName(weekday), month: MONTHS[month - 1], year, week };
}

function useLocalDay(offset: number): string | null {
  return useClientValue<string | null>(() => addDays(localDateString(), offset), null);
}

export function HeroDate() {
  const iso = useLocalDay(0);
  const date = iso ? describeDay(iso) : null;
  return (
    <span className={styles.dateRow}>
      <span className={styles.numeral}>{date?.day}</span>
      <span className={styles.dateMeta}>
        <span className={styles.weekday}>{date?.weekday}</span>
        <span className={styles.muted}>{date && `${date.month} ${date.year} · Week ${date.week}`}</span>
      </span>
    </span>
  );
}

export function TomorrowDate() {
  const iso = useLocalDay(1);
  const date = iso ? describeDay(iso) : null;
  return date ? `Tomorrow, ${date.weekday} ${date.day} ${date.month}` : "Tomorrow";
}
