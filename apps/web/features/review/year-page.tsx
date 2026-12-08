"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { useDaybook } from "../../components/app-shell";
import { useResetOn } from "../../components/use-reset-on";
import { PageHead } from "../../components/page-head";
import { icons } from "../../components/icons";
import { dayRange, localDateString, longDay, monthName, monthYear, shortDay } from "../../lib/dates";
import { printHref, yearRange } from "../../lib/print";
import { goalsCompletedIn, weekdayName } from "../../lib/review";
import { lastTwelveMonths, type CalendarMonth } from "../../lib/review-calendar";
import type { Dashboard, WishlistItem, YearReview } from "../../lib/types";
import { Proof, ReviewError, ReviewLoading, ReviewNav } from "./review-nav";
import shared from "./review.module.css";
import styles from "./year-page.module.css";

export type YearModel = { year: number; today: string; review: YearReview; goals: WishlistItem[]; recent: Dashboard | null };

const plural = (n: number, one: string, many: string) => `${n.toLocaleString()} ${n === 1 ? one : many}`;
const cx = (...names: (string | false | undefined)[]) => names.filter(Boolean).join(" ");
const initials = [["M", ""], ["T", ""], ["W", ""], ["T", ""], ["F", ""], ["S", "sat"], ["S", "sun"]] as const;

const dayOfYear = (date: string) => Math.round((Date.parse(`${date}T00:00:00Z`) - Date.parse(`${date.slice(0, 4)}-01-01T00:00:00Z`)) / 86_400_000) + 1;

export function YearPage({ year }: { year: number }) {
  const { api, today } = useDaybook();
  const [recent, setRecent] = useState<Dashboard | null>(null);
  useEffect(() => {
    const controller = new AbortController();
    api<Dashboard>(`/api/dashboard?month=${today.slice(0, 7)}`, { signal: controller.signal })
      .then((value) => { if (!controller.signal.aborted) setRecent(value); })
      .catch(() => {});
    return () => controller.abort();
  }, [api, today]);
  const [data, setData] = useState<{ review: YearReview; goals: WishlistItem[] } | null>(null);
  const [error, setError] = useState(false);
  const [attempt, setAttempt] = useState(0);

  useResetOn([api, year, attempt], () => { setData(null); setError(false); });
  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;
    Promise.all([
      api<YearReview>(`/api/review/year/${year}`, { signal }),
      api<WishlistItem[]>("/api/wishlist", { signal }),
    ])
      .then(([review, goals]) => { if (!signal.aborted) setData({ review, goals }); })
      .catch((cause: Error) => { if (!signal.aborted && cause.name !== "AbortError") setError(true); });
    return () => controller.abort();
  }, [api, year, attempt]);

  const currentYear = Number(today.slice(0, 4));
  const sub = year === currentYear ? dayRange(`${year}-01-01`, today, today) : year < currentYear ? dayRange(`${year}-01-01`, `${year}-12-31`, today) : "Your year of pages at a glance.";
  const head = (
    <PageHead section="journal" title={`${year} in review`} sub={sub}>
      <ReviewNav period="year" year={year} currentYear={currentYear} />
    </PageHead>
  );
  if (error) return <>{head}<ReviewError message="Unable to load this year." retry={() => setAttempt((value) => value + 1)} /></>;
  if (!data) return <>{head}<ReviewLoading>Loading {year}…</ReviewLoading></>;
  return <>{head}<YearView m={{ year, today, review: data.review, goals: data.goals, recent }} /></>;
}

export function YearView({ m }: { m: YearModel }) {
  const { review, year } = m;
  const currentYear = Number(m.today.slice(0, 4));
  const done = goalsCompletedIn(m.goals, year);
  const finished = m.goals.filter((item) => item.completedAt && new Date(item.completedAt).getFullYear() === year);
  const average = review.daysWritten ? Math.round(review.totalWords / review.daysWritten) : 0;
  const streak = review.longestStreak;

  return (
    <div className={shared.page}>
      <section className={`leaf ${shared.leaf}`} aria-label={`${year} summary`}>
        {review.daysWritten === 0 ? <p className={styles.none}>No entries in {year}.</p> : (
          <>
            <h2 className="visually-hidden">Totals</h2>
            <ul className={styles.totals}>
              <li><p className={styles.total}>{plural(review.daysWritten, "day", "days")} written</p><p className={styles.totalNote}>{year === currentYear ? `of ${dayOfYear(m.today)} so far` : `in ${year}`}</p></li>
              <li><p className={styles.total}>{plural(review.totalWords, "word", "words")}</p><p className={styles.totalNote}>about {average.toLocaleString()} on a day you wrote</p></li>
              {review.busiestWeekday && <li><p className={styles.total}>Most on {weekdayName(review.busiestWeekday.weekday)}s</p><p className={styles.totalNote}>{review.busiestWeekday.days} of them</p></li>}
              <li><p className={styles.total}>{done ? `${plural(done, "goal", "goals")} finished` : year < currentYear ? "No goals finished" : "No goals finished yet"}</p><p className={styles.totalNote}>in {year}</p></li>
            </ul>
          </>
        )}

        {m.recent && <Months months={lastTwelveMonths(m.recent.activity, m.today)} today={m.today} />}

        {(review.longestEntry || streak) && (
          <section className={shared.section} aria-labelledby="year-lines">
            <div className={shared.sectionHead}><h2 id="year-lines" className={shared.sectionTitle}>The year in a few lines</h2></div>
            <ul className={styles.sentences}>
              {review.longestEntry && <li>Your longest page ran to {plural(review.longestEntry.words, "word", "words")}, on <Proof href={`/journal/${review.longestEntry.date}`}>{longDay(review.longestEntry.date, m.today)}</Proof>.</li>}
              {streak && <li>Your longest stretch: {streak.count > 1 ? `${streak.count} days in a row` : "1 day"}, <Proof href={`/journal/${streak.startsOn}`}>{streak.startsOn === streak.endsOn ? shortDay(streak.startsOn, m.today) : dayRange(streak.startsOn, streak.endsOn, m.today)}</Proof>.</li>}
            </ul>
          </section>
        )}

        {finished.length > 0 && (
          <section className={shared.section} data-section="wishlist" aria-labelledby="year-goals">
            <div className={shared.sectionHead}>
              <h2 id="year-goals" className={cx(shared.sectionTitle, shared.markWishlist)}>Goals finished</h2>
              <Link className={`plain ${shared.action}`} href="/wishlist">Open wishlist{icons.right}</Link>
            </div>
            <ul className={styles.finished}>
              {finished.map((item) => (
                <li key={item.id}>
                  <span className={styles.check} aria-hidden="true">{icons.check}</span>
                  <span className={styles.finishedBody}>
                    <span className={styles.finishedTitle}>{item.title}</span>
                    <span className={styles.finishedMeta}>Finished {shortDay(localDateString(new Date(item.completedAt ?? "")), m.today)}{item.category ? ` · ${item.category}` : ""}</span>
                  </span>
                </li>
              ))}
            </ul>
          </section>
        )}

        <p className={styles.footLinks}>
          <Link className={`plain ${shared.action}`} href="/life">See your life in weeks{icons.right}</Link>
          {review.daysWritten > 0 && <Link className="plain" href={printHref(yearRange(year))}>{icons.print}Print this year</Link>}
        </p>
      </section>
    </div>
  );
}

function Months({ months, today }: { months: CalendarMonth[]; today: string }) {
  const thisYear = today.slice(0, 4);
  return (
    <section className={shared.section} data-section="journal" aria-labelledby="year-pages">
      <div className={styles.monthsHead}>
        <h2 id="year-pages" className={cx(shared.sectionTitle, shared.markJournal)}>Your last twelve months</h2>
        <p className={styles.legend}>
          <span className={styles.legendItem}><span className={cx(styles.swatch, styles.tint1)} aria-hidden="true" />Shorter pages</span>
          <span className={styles.legendItem}><span className={cx(styles.swatch, styles.tint2)} aria-hidden="true" />Longer pages</span>
        </p>
      </div>
      <ol className={styles.months}>
        {months.map((month) => {
          const name = month.month.startsWith(thisYear) ? monthName(month.month) : monthYear(month.month);
          return (
            <li key={month.month} className={styles.month}>
              <h3 className={styles.monthHead}>
                <Link className={styles.monthLink} href={`/journal/${month.month}-01`}>
                  <span className={styles.monthName}>{name}</span>
                  <span className={styles.monthCount}>{month.written ? plural(month.written, "day", "days") : "No pages"}</span>
                </Link>
              </h3>
              <span className={styles.initials} aria-hidden="true">
                {initials.map(([letter, kind], index) => <span key={index} className={cx(kind === "sat" && styles.sat, kind === "sun" && styles.sun)}>{letter}</span>)}
              </span>
              <span className={styles.grid}>
                {Array.from({ length: month.lead }, (_, index) => <span key={`lead-${index}`} aria-hidden="true" />)}
                {month.days.map((day) => {
                  const className = cx(styles.day, day.tint === 1 && styles.tint1, day.tint === 2 && styles.tint2, day.today && styles.today);
                  return day.words > 0
                    ? <Link key={day.date} className={className} href={`/journal/${day.date}`} aria-label={`${longDay(day.date, today)}, ${plural(day.words, "word", "words")}${day.today ? ", today" : ""}`}><span className={styles.dayNum}>{day.day}</span></Link>
                    : <span key={day.date} className={className} aria-hidden="true"><span className={styles.dayNum}>{day.day}</span></span>;
                })}
              </span>
            </li>
          );
        })}
      </ol>
    </section>
  );
}
