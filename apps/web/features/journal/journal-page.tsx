"use client";

import { useEffect, useMemo, useRef, useState, type FormEvent, type MouseEvent, type ReactNode } from "react";
import { useNowment, useLocalToday } from "../../components/app-shell";
import { icons } from "../../components/icons";
import { PageLink } from "../../components/page-link";
import { useResetOn } from "../../components/use-reset-on";
import { calendarMonthDays, isValidDate, localDayRange, longDay } from "../../lib/dates";
import type { Thought } from "../../lib/types";
import { DayEditor } from "./day-editor";
import { JournalMargin, MonthCalendar } from "./journal-margin";
import { dayShortcut, shiftDate, shiftMonth } from "./leaf-date";
import { useDismiss } from "./use-dismiss";
import styles from "./journal-page.module.css";
export { applyJournalOnboardingStatus, countWords, putJournalEntry, resumeJournalDraft } from "./day-editor";

function DateChooser({ date, today, onGo }: { date: string; today: string | null; onGo(date: string): void }) {
  const details = useRef<HTMLDetailsElement>(null);
  const [value, setValue] = useState({ date, value: date });
  useDismiss(details);
  const current = value.date === date ? value.value : date;
  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (!isValidDate(current) || (today && current > today)) return;
    if (details.current) details.current.open = false;
    onGo(current);
  };
  return <details ref={details} className={`${styles.popover} ${styles.chooser}`}>
    <summary className={`secondary ${styles.tool}`}>{icons.calendar}Choose a date</summary>
    <form className={`${styles.panel} ${styles.chooserPanel}`} onSubmit={submit}>
      <label htmlFor="journal-date" className="field-label">Date</label>
      <div className={styles.chooserRow}>
        <input id="journal-date" type="date" className={styles.dateInput} value={current} max={today ?? undefined} required onChange={(event) => setValue({ date, value: event.target.value })} />
        <button type="submit" className="secondary">Go to date</button>
      </div>
    </form>
  </details>;
}

function MonthToggle({ children }: { children: ReactNode }) {
  const details = useRef<HTMLDetailsElement>(null);
  useDismiss(details);
  const closeOnLink = (event: MouseEvent<HTMLDivElement>) => {
    if (event.target instanceof Element && event.target.closest("a") && details.current) details.current.open = false;
  };
  return <details ref={details} className={`${styles.popover} ${styles.monthToggle}`}>
    <summary className={`secondary ${styles.tool}`}>{icons.calendar}Month</summary>
    <div className={`${styles.panel} ${styles.monthPanel}`} onClick={closeOnLink}>{children}</div>
  </details>;
}

const monthPath = (month: string) => `/api/journal/month/${month}`;
const dayThoughtsPath = (date: string) => {
  const { from, to } = localDayRange(date);
  return `/api/thoughts?from=${encodeURIComponent(from)}&to=${encodeURIComponent(to)}`;
};

export function JournalPage({ date }: { date: string }) {
  const { setStatus, pages, kept } = useNowment();
  const { api } = kept;
  const today = useLocalToday(null);
  const [monthChoice, setMonthChoice] = useState({ date, month: date.slice(0, 7) });
  const [monthDates, setMonthDates] = useState<{ month: string; dates: string[] } | null>(null);
  const [markerRevision, setMarkerRevision] = useState(0);
  const [dayThoughts, setDayThoughts] = useState<{ date: string; thoughts: Thought[] } | null>(null);
  const [thoughtsError, setThoughtsError] = useState("");
  const [thoughtsAttempt, setThoughtsAttempt] = useState(0);
  const month = monthChoice.date === date ? monthChoice.month : date.slice(0, 7);
  const previous = shiftDate(date, -1);
  const next = shiftDate(date, 1);
  const canNext = !!today && date < today;
  const isToday = today === date;

  const earlierThoughts = useMemo(() => kept.peek<Thought[]>(dayThoughtsPath(date)), [date, kept]);
  const earlierDates = useMemo(() => kept.peek<string[]>(monthPath(month)), [kept, month]);

  useResetOn([api, date, thoughtsAttempt], () => { setDayThoughts(null); setThoughtsError(""); });
  useEffect(() => {
    const controller = new AbortController();
    api<Thought[]>(dayThoughtsPath(date), { signal: controller.signal })
      .then((thoughts) => { if (!controller.signal.aborted) setDayThoughts({ date, thoughts }); })
      .catch((cause: Error) => { if (!controller.signal.aborted && cause.name !== "AbortError") setThoughtsError("Unable to load this day's thoughts."); });
    return () => controller.abort();
  }, [api, date, thoughtsAttempt]);

  useEffect(() => {
    const controller = new AbortController();
    api<string[]>(monthPath(month), { signal: controller.signal })
      .then((dates) => { if (!controller.signal.aborted) setMonthDates({ month, dates }); })
      .catch((cause: Error) => {
        if (!controller.signal.aborted && cause.name !== "AbortError") setStatus("Unable to refresh calendar.", "error");
      });
    return () => controller.abort();
  }, [api, markerRevision, month, setStatus]);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.defaultPrevented || document.querySelector("dialog[open]")) return;
      if (event.target instanceof Element && event.target.closest("input, textarea, select, [contenteditable]")) return;
      const shortcut = dayShortcut(event);
      if (!shortcut || !today) return;
      const target = shortcut === "previous" ? shiftDate(date, -1) : shortcut === "next" ? shiftDate(date, 1) : today;
      if (target > today) return;
      event.preventDefault();
      if (target !== date) pages.open(`/journal/${target}`);
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [date, pages, today]);

  const moveMonth = (offset: number) => {
    const value = shiftMonth(month, offset);
    try { calendarMonthDays(value); setMonthChoice({ date, month: value }); }
    catch { setStatus("Invalid calendar month.", "error"); }
  };
  const written = monthDates?.month === month ? monthDates.dates : earlierDates;
  const marked = written ? new Set(written) : null;
  const thoughts = dayThoughts?.date === date ? dayThoughts.thoughts : thoughtsError ? undefined : earlierThoughts;

  return <div className={styles.page} data-section="journal">
    <nav className={styles.nav} aria-label="Days">
      <div className={styles.steps}>
        <PageLink atOnce href={`/journal/${previous}`} className={`plain ${styles.step}`} aria-label={`Previous day, ${longDay(previous, today ?? previous)}`} aria-keyshortcuts="Alt+ArrowLeft" title="Previous day (Alt+Left arrow)">
          {icons.left}<span className={styles.stepLabel}>Previous day</span>
        </PageLink>
        {canNext
          ? <PageLink atOnce href={`/journal/${next}`} className={`plain ${styles.step} ${styles.stepNext}`} aria-label={`Next day, ${longDay(next, today ?? next)}`} aria-keyshortcuts="Alt+ArrowRight" title="Next day (Alt+Right arrow)">
            <span className={styles.stepLabel}>Next day</span>{icons.right}
          </PageLink>
          : <button type="button" className={`plain ${styles.step} ${styles.stepNext}`} aria-label="Next day" title="Next day (Alt+Right arrow)" disabled>
            <span className={styles.stepLabel}>Next day</span>{icons.right}
          </button>}
      </div>
      <div className={styles.jumps}>
        <DateChooser date={date} today={today} onGo={(target) => pages.open(`/journal/${target}`)} />
        <MonthToggle><MonthCalendar prefix="journal-narrow" month={month} date={date} today={today} marked={marked} onMonth={moveMonth} /></MonthToggle>
        {today && (isToday
          ? <PageLink atOnce href={`/journal/${today}`} className={`plain ${styles.tool} ${styles.todayLink}`} aria-current="date" aria-keyshortcuts="Alt+T" title="Today (Alt+T)">Today</PageLink>
          : <PageLink atOnce href={`/journal/${today}`} className={`secondary ${styles.tool} ${styles.backToday}`} aria-keyshortcuts="Alt+T" title="Back to today (Alt+T)">Back to today</PageLink>)}
      </div>
    </nav>
    <DayEditor date={date} onSaved={() => setMarkerRevision((revision) => revision + 1)} margin={(details) => (!details.checking || (thoughts && marked && details.history.versions)) && <JournalMargin
      date={date}
      today={today}
      month={month}
      marked={marked}
      onMonth={moveMonth}
      thoughts={thoughts ? { list: thoughts } : null}
      thoughtsError={thoughtsError}
      onRetryThoughts={() => setThoughtsAttempt((value) => value + 1)}
      details={details}
    />} />
  </div>;
}
