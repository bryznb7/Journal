"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { useDaybook } from "../../components/app-shell";
import { useResetOn } from "../../components/use-reset-on";
import { PageHead } from "../../components/page-head";
import { icons } from "../../components/icons";
import { addDays } from "../../lib/activity";
import { localDateString, localDayRange } from "../../lib/dates";
import { goalsDue, weekSummary } from "../../lib/review";
import { excerpt, firstLine, yearAgoThisWeek } from "../../lib/review-calendar";
import { thoughtLabel } from "../../lib/search";
import type { Dashboard, JournalEntry, Thought, WishlistItem } from "../../lib/types";
import { Proof, ReviewError, ReviewLoading, ReviewNav } from "./review-nav";
import shared from "./review.module.css";
import styles from "./week-page.module.css";

type Week = { today: string; dashboard: Dashboard; thoughts: Thought[]; goals: WishlistItem[] };
export type WeekModel = Week & { texts: Record<string, string> | null };

const at = (date: string) => new Date(`${date}T12:00:00`);
const longDay = (date: string) => at(date).toLocaleDateString(undefined, { weekday: "long", month: "long", day: "numeric" });
const weekday = (date: string, form: "long" | "short") => at(date).toLocaleDateString(undefined, { weekday: form });
const shortDate = (date: string) => at(date).toLocaleDateString(undefined, { month: "short", day: "numeric" });
const dayMonth = (date: string) => at(date).toLocaleDateString(undefined, { month: "long", day: "numeric" });
const fullDate = (date: string) => at(date).toLocaleDateString(undefined, { weekday: "long", year: "numeric", month: "long", day: "numeric" });
const plural = (n: number, one: string, many: string) => `${n.toLocaleString()} ${n === 1 ? one : many}`;
const cx = (...names: (string | false | undefined)[]) => names.filter(Boolean).join(" ");

export function weekTextDates(week: Week): string[] {
  const { days } = weekSummary(week.dashboard.activity, week.today);
  const ago = yearAgoThisWeek(week.dashboard.activity, week.today);
  return [...days.filter((day) => day.words > 0).map((day) => day.date), ...(ago ? [ago.date] : [])];
}

export function WeekPage() {
  const { api, today } = useDaybook();
  const [week, setWeek] = useState<Week | null>(null);
  const [texts, setTexts] = useState<{ week: Week; texts: Record<string, string> } | null>(null);
  const [error, setError] = useState(false);
  const [attempt, setAttempt] = useState(0);

  useResetOn([api, attempt, today], () => setError(false));
  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;
    Promise.all([
      api<Dashboard>(`/api/dashboard?month=${today.slice(0, 7)}`, { signal }),
      api<Thought[]>(`/api/thoughts?from=${localDayRange(addDays(today, -6)).from}&to=${localDayRange(today).to}`, { signal }),
      api<WishlistItem[]>("/api/wishlist", { signal }),
    ])
      .then(([dashboard, thoughts, goals]) => { if (!signal.aborted) setWeek({ today, dashboard, thoughts, goals }); })
      .catch((cause: Error) => { if (!signal.aborted && cause.name !== "AbortError") setError(true); });
    return () => controller.abort();
  }, [api, attempt, today]);

  useEffect(() => {
    if (!week) return;
    const controller = new AbortController();
    const { signal } = controller;
    Promise.all(weekTextDates(week).map((date) => api<JournalEntry>(`/api/journal/${date}`, { signal }).then((entry) => [date, entry.content] as const, () => null)))
      .then((found) => { if (!signal.aborted) setTexts({ week, texts: Object.fromEntries(found.filter((pair) => pair !== null)) }); });
    return () => controller.abort();
  }, [api, week]);

  const currentYear = Number(today.slice(0, 4));
  const head = (sub: string) => (
    <PageHead section="home" title="Your week" sub={sub}>
      <ReviewNav period="week" year={currentYear} currentYear={currentYear} />
    </PageHead>
  );
  if (error) return <>{head("The last seven days at a glance.")}<ReviewError message="Unable to load your week." retry={() => setAttempt((value) => value + 1)} /></>;
  if (!week) return <>{head("The last seven days at a glance.")}<ReviewLoading>Loading your week…</ReviewLoading></>;
  return <>{head(`${longDay(addDays(week.today, -6))} to ${longDay(week.today)}`)}<WeekView m={{ ...week, texts: texts?.week === week ? texts.texts : null }} /></>;
}

export function WeekView({ m }: { m: WeekModel }) {
  const { days, daysWritten, totalWords } = weekSummary(m.dashboard.activity, m.today);
  const due = goalsDue(m.goals, m.today);
  const thoughtCount = m.thoughts.length;
  const todayOpen = days[6].words === 0;
  const ago = yearAgoThisWeek(m.dashboard.activity, m.today);
  const agoText = ago && m.texts?.[ago.date] ? excerpt(m.texts[ago.date]) : "";

  return (
    <div className={shared.page}>
      <section className={styles.strip} aria-labelledby="week-days">
        <h2 id="week-days" className="visually-hidden">The seven days</h2>
        <ol className={styles.cells}>
          {days.map((day) => {
            const isToday = day.date === m.today;
            const written = day.words > 0;
            const label = isToday
              ? `Today, ${longDay(day.date)}, ${written ? "written" : "write today’s page"}`
              : `${longDay(day.date)}, ${written ? "written" : "add a few lines"}`;
            return (
              <li key={day.date}>
                <Link className={cx(styles.cell, written ? styles.cellWritten : styles.cellOpen, isToday && styles.cellToday)} href={`/journal/${day.date}`} aria-label={label} aria-current={isToday ? "date" : undefined}>
                  <span className={styles.cellTop} aria-hidden="true"><span>{weekday(day.date, "short")}</span>{isToday && <span className={styles.todayMark}>Today</span>}</span>
                  <span className={styles.cellNum} aria-hidden="true">{at(day.date).getDate()}</span>
                  {written
                    ? <span className={styles.writtenDot} aria-hidden="true" />
                    : <span className={styles.invite} aria-hidden="true">{icons.plus}<span className={styles.wide}>{isToday ? "Write" : "Add a few lines"}</span></span>}
                </Link>
              </li>
            );
          })}
        </ol>
        {todayOpen && <Link className={`button-link primary ${styles.phoneWrite}`} href={`/journal/${m.today}`}>Write today’s page</Link>}
      </section>

      <section className={`leaf ${shared.leaf}`} aria-label="This week">
        <p className={shared.summary}>
          You wrote on {daysWritten ? <Proof href="#week-journal">{daysWritten} of the last 7 days</Proof> : `${daysWritten} of the last 7 days`}, {plural(totalWords, "word", "words")} in all.{" "}
          {thoughtCount ? <><Proof href="#week-thoughts">{plural(thoughtCount, "thought", "thoughts")}</Proof> captured</> : "No thoughts captured"},{" "}
          {due.length ? <><Proof href="#week-goals">{plural(due.length, "goal", "goals")}</Proof> {due.length === 1 ? "is" : "are"} due or overdue.</> : "and no goals are due."}
        </p>
        <section className={shared.section} data-section="journal" aria-labelledby="week-journal">
          <div className={shared.sectionHead}><h2 id="week-journal" className={cx(shared.sectionTitle, shared.markJournal)}>Journal</h2></div>
          <ol className={styles.ledger}>
            {days.map((day) => {
              const isToday = day.date === m.today;
              const when = <span className={styles.when}><span className={styles.whenDay}>{weekday(day.date, "long")}</span><span className={styles.whenDate}>{shortDate(day.date)}</span></span>;
              if (isToday && !day.words) return (
                <li key={day.date} className={styles.todayRow}>
                  {when}
                  <Link className={`button-link primary ${styles.todayWrite}`} href={`/journal/${day.date}`}>Write today’s page<span className={styles.chevron} aria-hidden="true">{icons.right}</span></Link>
                </li>
              );
              const text = m.texts?.[day.date];
              return (
                <li key={day.date}>
                  <Link className={styles.row} href={`/journal/${day.date}`}>
                    {when}
                    {day.words
                      ? <span className={styles.line}>{text ? firstLine(text) : ""}</span>
                      : <span className={styles.open}>Add a few lines</span>}
                    <span className={styles.words}>{day.words ? plural(day.words, "word", "words") : ""}</span>
                    <span className={styles.chevron} aria-hidden="true">{icons.right}</span>
                  </Link>
                </li>
              );
            })}
          </ol>
        </section>
      </section>

      <div className={shared.panel}>
        <div className={styles.pair}>
          <section className={styles.part} data-section="thoughts" aria-labelledby="week-thoughts">
            <div className={shared.sectionHead}><h2 id="week-thoughts" className={cx(shared.sectionTitle, shared.markThoughts)}>Thoughts</h2></div>
            {thoughtCount ? (
              <ul className={styles.list}>
                {m.thoughts.map((thought) => (
                  <li key={thought.id}>
                    <Link className={styles.item} href={`/thoughts/${thought.id}`}>
                      <span className={styles.itemTitle}>{thoughtLabel(thought)}</span>
                      <span className={styles.meta}>{thought.typeName} · {at(localDateString(new Date(thought.createdAt))).toLocaleDateString(undefined, { weekday: "short", month: "short", day: "numeric" })}</span>
                    </Link>
                  </li>
                ))}
              </ul>
            ) : <p className={styles.empty}>No thoughts captured this week.</p>}
          </section>
          <section className={styles.part} data-section="wishlist" aria-labelledby="week-goals">
            <div className={shared.sectionHead}>
              <h2 id="week-goals" className={cx(shared.sectionTitle, shared.markWishlist)}>Goals due or overdue</h2>
              <Link className={`plain ${shared.action}`} href="/wishlist">Open wishlist{icons.right}</Link>
            </div>
            {due.length ? (
              <ul className={styles.list}>
                {due.map(({ item, overdue }) => (
                  <li key={item.id} className={styles.goal}>
                    <span className={styles.goalTop}><span className={styles.itemTitle}>{item.title}</span><span className={styles.percent}>{item.progress}%</span></span>
                    <span className={styles.bar} aria-hidden="true"><span className={styles.barFill} style={{ width: `${Math.max(0, Math.min(100, item.progress))}%` }} /></span>
                    <span className={styles.meta}>{overdue ? `Ended ${dayMonth(item.endsOn)}` : `Ends ${dayMonth(item.endsOn)}`}</span>
                  </li>
                ))}
              </ul>
            ) : <p className={styles.empty}>No goals due this week.</p>}
          </section>
        </div>
      </div>

      {ago && (
        <section className={shared.panel} data-section="memories" aria-labelledby="week-ago">
          <div className={shared.sectionHead}>
            <h2 id="week-ago" className={cx(shared.sectionTitle, shared.markMemories)}>A year ago this week</h2>
            <p className={shared.headNote}>{fullDate(ago.date)}</p>
          </div>
          {agoText && <blockquote className={styles.memory}><p>{agoText}</p></blockquote>}
          <Link className={`plain ${shared.action}`} href={`/journal/${ago.date}`}>Open that day{icons.right}</Link>
        </section>
      )}
    </div>
  );
}

