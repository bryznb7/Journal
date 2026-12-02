"use client";

import Link from "next/link";
import { useDaybook } from "../../components/app-shell";
import { icons } from "../../components/icons";
import { calendarMonthDays } from "../../lib/dates";
import { thoughtLabel } from "../../lib/search";
import type { Thought } from "../../lib/types";
import type { DayDetails, DayHistory } from "./day-editor";
import { countWords } from "./day-editor";
import { leafIcons } from "./leaf-icons";
import { daySummary, mondayFirst, monthSentence, plural, shiftMonth } from "./leaf-date";
import styles from "./journal-margin.module.css";

const initials = [["M", "Monday"], ["T", "Tuesday"], ["W", "Wednesday"], ["T", "Thursday"], ["F", "Friday"], ["S", "Saturday"], ["S", "Sunday"]];
const longDay = (date: string) => new Date(`${date}T12:00:00`).toLocaleDateString(undefined, { weekday: "long", day: "numeric", month: "long" });
const monthLabel = (month: string, options: Intl.DateTimeFormatOptions) => new Date(`${month}-01T12:00:00`).toLocaleDateString(undefined, options);

export function MonthCalendar({ prefix, month, date, today, marked, onMonth }: {
  prefix: string;
  month: string;
  date: string;
  today: string | null;
  marked: Set<string> | null;
  onMonth(offset: number): void;
}) {
  const days = calendarMonthDays(month);
  const previous = shiftMonth(month, -1);
  const next = shiftMonth(month, 1);
  const canNext = !today || next <= today.slice(0, 7);
  const written = marked ? days.filter((day) => marked.has(day.date)).length : null;
  const titleId = `${prefix}-month`;
  return <div className={styles.calendar}>
    <div className={styles.calHead}>
      <h2 id={titleId} className={styles.calTitle}>{monthLabel(month, { month: "long", year: "numeric" })}</h2>
      <div className={styles.monthNav}>
        <button type="button" className={`plain ${styles.iconButton}`} aria-label="Previous month" title={monthLabel(previous, { month: "long", year: "numeric" })} onClick={() => onMonth(-1)}>{icons.left}</button>
        <button type="button" className={`plain ${styles.iconButton}`} aria-label="Next month" title={monthLabel(next, { month: "long", year: "numeric" })} disabled={!canNext} onClick={() => onMonth(1)}>{icons.right}</button>
      </div>
    </div>
    <div className={styles.initials} aria-hidden="true">
      {initials.map(([letter, name], index) => <span key={name} className={index === 5 ? styles.sat : index === 6 ? styles.sun : undefined}>{letter}</span>)}
    </div>
    <div className={styles.grid} role="group" aria-label={`Journal dates for ${month}`}>
      {Array.from({ length: mondayFirst(days[0].weekday) }, (_, index) => <span key={`space-${index}`} aria-hidden="true" />)}
      {days.map((day) => {
        const wrote = marked?.has(day.date) ?? false;
        const isToday = day.date === today;
        const cell = [styles.cell, isToday && styles.cellToday, day.date === date && styles.cellSelected, wrote && styles.cellWritten].filter(Boolean).join(" ");
        if (today && day.date > today) return <span key={day.date} className={`${styles.cell} ${styles.cellFuture}`}>
          <span className="visually-hidden">{longDay(day.date)}, not yet</span><span aria-hidden="true">{day.day}</span>
        </span>;
        return <Link key={day.date} href={`/journal/${day.date}`} className={cell} aria-current={day.date === date ? "date" : undefined}
          aria-label={`${longDay(day.date)}${isToday ? ", today" : ""}${wrote ? ", journal entry" : ""}`}>{day.day}</Link>;
      })}
    </div>
    <div className={styles.calFoot}>
      <p className={styles.total}>{written === null ? "" : monthSentence(written, monthLabel(month, { month: "long" }), today?.slice(0, 7) === month)}</p>
      <p className={styles.legend} aria-hidden="true"><span className={styles.legendWritten}>Written</span><span className={styles.legendToday}>Today</span></p>
    </div>
  </div>;
}

type DayThoughts = { list: Thought[] } | null;

function ThisDay({ prefix, thoughts, tags }: { prefix: string; thoughts: DayThoughts; tags: string[] }) {
  const { openSearch } = useDaybook();
  return <>
    <div className={styles.group}>
      <h3 id={`${prefix}-thoughts`} className={styles.groupTitle}>Thoughts</h3>
      {thoughts && (thoughts.list.length > 0
        ? <ul className={styles.thoughtList} aria-labelledby={`${prefix}-thoughts`}>
          {thoughts.list.map((thought) => <li key={thought.id}>
            <Link className={styles.thought} href={`/thoughts/${thought.id}`}>
              <span className={styles.thoughtTitle}>{thoughtLabel(thought)}</span>
              <span className={styles.thoughtType}>{thought.typeName}</span>
            </Link>
          </li>)}
        </ul>
        : <p className={styles.empty}>No thoughts noted on this day.</p>)}
      <Link href="/thoughts/new" className={`plain ${styles.newThought}`}>{icons.plus}New thought</Link>
    </div>
    <div className={styles.group}>
      <h3 id={`${prefix}-tags`} className={styles.groupTitle}>Tags</h3>
      {tags.length > 0
        ? <ul className={styles.chips} aria-labelledby={`${prefix}-tags`}>
          {tags.map((tag) => <li key={tag}>
            <button type="button" className="chip-button" aria-label={`Search for #${tag}`} onClick={() => openSearch(`#${tag}`)}><span className={styles.hash} aria-hidden="true">#</span>{tag}</button>
          </li>)}
        </ul>
        : <p className={styles.empty}>Write a #tag anywhere in your entry and it gathers here.</p>}
    </div>
  </>;
}

function Versions({ history }: { history: DayHistory }) {
  const { versions } = history;
  return <details className={styles.versions}>
    <summary className={styles.versionsSummary}>
      <span className={styles.sectionTitle}>Version history</span>
      <span className={styles.count}>{versions === null ? "" : versions.length === 0 ? "None yet" : plural(versions.length, "version", "versions")}</span>
      <span className={styles.chevron}>{leafIcons.chevronDown}</span>
    </summary>
    <div className={styles.versionsBody}>
      {history.failed && versions === null ? <div role="alert" className={styles.alert}><p>Unable to load versions.</p><button type="button" className="secondary" onClick={history.retry}>Retry</button></div>
        : versions === null ? <p role="status" className={styles.empty}>Loading versions…</p>
        : versions.length === 0 ? <p className={styles.empty}>Versions are kept as you write, so you can look back at any of them.</p>
        : <ol className={styles.versionList}>
          {versions.map((version, index) => {
            const time = new Date(version.savedAt).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" });
            const words = plural(countWords(version.content), "word", "words");
            return <li key={`${version.savedAt}-${index}`} className={styles.version}>
              <p className={styles.versionMeta}><time dateTime={version.savedAt} className={styles.versionTime}>{time}</time><span className={styles.versionWords}>{words}</span></p>
              <button type="button" className={`plain ${styles.preview}`} aria-haspopup="dialog" disabled={!history.ready} aria-label={`Preview the version from ${time}, ${words}`} onClick={() => history.preview(version.savedAt)}>Preview</button>
            </li>;
          })}
        </ol>}
    </div>
  </details>;
}

export function JournalMargin({ date, today, month, marked, onMonth, thoughts, thoughtsError, onRetryThoughts, details }: {
  date: string;
  today: string | null;
  month: string;
  marked: Set<string> | null;
  onMonth(offset: number): void;
  thoughts: DayThoughts;
  thoughtsError: string;
  onRetryThoughts(): void;
  details: DayDetails;
}) {
  const summary = daySummary({ thoughts: thoughts ? thoughts.list.length : null, tags: details.tags.length, versions: details.history.versions?.length ?? null });
  return <aside className={styles.margin} aria-label="Month and this day">
    <section className={`${styles.section} ${styles.calSection}`} aria-labelledby="journal-wide-month">
      <MonthCalendar prefix="journal-wide" month={month} date={date} today={today} marked={marked} onMonth={onMonth} />
    </section>
    {thoughtsError && <div role="alert" className={`${styles.section} ${styles.alert}`}><p>{thoughtsError}</p><button type="button" className="secondary" onClick={onRetryThoughts}>Retry thoughts</button></div>}
    <section className={`${styles.section} ${styles.daySection}`} aria-labelledby="journal-day-heading">
      <h2 id="journal-day-heading" className={styles.sectionTitle}>This day</h2>
      <ThisDay prefix="journal-wide" thoughts={thoughts} tags={details.tags} />
    </section>
    <section className={`${styles.section} ${styles.versionSection}`} aria-label="Version history">
      <Versions history={details.history} />
    </section>
    <details className={styles.dayDetails}>
      <summary className={styles.detailsSummary}>
        <span className={styles.detailsLabel}>This day</span>
        <span className={styles.count}>{summary}</span>
        <span className={styles.chevron}>{leafIcons.chevronDown}</span>
      </summary>
      <div className={styles.detailsBody}>
        <ThisDay prefix="journal-narrow" thoughts={thoughts} tags={details.tags} />
      </div>
    </details>
  </aside>;
}
