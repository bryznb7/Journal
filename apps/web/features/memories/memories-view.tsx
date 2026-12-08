"use client";

import Link from "next/link";
import { useEffect, useRef, useState, type RefObject } from "react";
import { icons } from "../../components/icons";
import { PageHeading } from "../../components/page-heading";
import { clockTime, dayMonth, longDay, weekdayOf } from "../../lib/dates";
import { markdownToPlain } from "../../lib/markdown";
import { appendMemoryPage, dayOfYear, isPickableDate, memoriesHref, memoryHref, memoryYearParam, memoryYears, memoryYearSummary, shiftDate, unwrittenLabel, unwrittenYears, yearsAgoLabel, type MemoryYear } from "../../lib/memories";
import { thoughtLabel } from "../../lib/search";
import type { MemoryItem } from "../../lib/types";
import styles from "./memories-view.module.css";

export type DayState = { status: "loading" | "error" | "ready"; items: MemoryItem[]; error: string };
type TimelineState ={ items: MemoryItem[]; loaded: boolean; loading: boolean; error: string; cursor: string | null };

export type MemoriesModel = { today: string; date: string; year: string | null; day: DayState; timeline: TimelineState; pending?: boolean };

type Handlers = {
  onPickDate?: (date: string) => void;
  onRetryDay?: () => void;
  onLoadOlder?: () => void;
  timelineRef?: RefObject<HTMLDivElement | null>;
};

const cx = (...names: (string | false | undefined)[]) => names.filter(Boolean).join(" ");

const timeOf = (createdAt: string) => clockTime(new Date(createdAt));

function Header({ today, date, onPickDate }: { today: string; date: string; onPickDate?: (date: string) => void }) {
  const label = dayMonth(date, date);
  const sameYear = date.slice(0, 4) === today.slice(0, 4);
  const previous = shiftDate(date, -1);
  const next = shiftDate(date, 1);
  const isToday = date === today;
  return <header className={styles.head} data-section="memories">
    <PageHeading className={styles.title}><span className={styles.mark} aria-hidden="true" />Memories</PageHeading>
    <div className={styles.headTools}>
      <nav className={styles.dateNav} aria-label="Dates">
        <Link href={memoriesHref(previous, today)} scroll={false} className={styles.step} aria-label={`Previous date, ${dayMonth(previous, today)}`}>{icons.left}</Link>
        <label className={styles.dateButton}>
          <span className={styles.dateIcon} aria-hidden="true">{icons.calendar}</span>
          <span className={styles.dateStack} aria-hidden="true">
            <span className={styles.dateMain}>{label}</span>
            {isToday ? <span className={styles.todayMark}>Today</span> : <span className={styles.dateYear}>{sameYear ? weekdayOf(date) : date.slice(0, 4)}</span>}
          </span>
          <input
            type="date"
            className={styles.dateInput}
            aria-label={`Choose a date, ${longDay(date, today)}${isToday ? ", today" : ""}`}
            key={date}
            defaultValue={date}
            max={today}
            onClick={(event) => { try { event.currentTarget.showPicker(); } catch { return; } }}
            onChange={(event) => { const value = event.currentTarget.value; if (value !== date && isPickableDate(value, today)) onPickDate?.(value); }}
          />
        </label>
        {isToday
          ? <button type="button" className={styles.step} aria-label="Next date" disabled>{icons.right}</button>
          : <Link href={memoriesHref(next, today)} scroll={false} className={styles.step} aria-label={`Next date, ${dayMonth(next, today)}`}>{icons.right}</Link>}
      </nav>
      {!isToday && <Link href="/memories" scroll={false} className={cx("plain", styles.backToday)}>Back to today</Link>}
    </div>
  </header>;
}

function firstLine(item: MemoryItem): string {
  const text = markdownToPlain(item.excerpt);
  if (item.kind === "thought" && item.title) return item.title;
  return text.match(/^.*?[.!?](?=\s|$)/)?.[0] ?? text;
}

function YearRail({ years, selected, unwritten, today, date }: { years: MemoryYear[]; selected: MemoryYear; unwritten: number[]; today: string; date: string }) {
  return <nav className={styles.rail} aria-labelledby="memories-rail-title">
    <h2 id="memories-rail-title" className={styles.railTitle}>Earlier years</h2>
    <ul className={styles.yearList}>
      {years.map((entry) => {
        const current = entry.year === selected.year;
        return <li key={entry.year}>
          <Link href={memoriesHref(date, today, entry.year)} scroll={false} className={styles.yearRow} aria-current={current ? "page" : undefined}>
            <span className={styles.yearNum}>{entry.year}</span>
            <span className={styles.yearAgo}>{yearsAgoLabel(entry.day, today)}</span>
            {!current && <span className={styles.yearLine}>{firstLine(entry.items[0])}</span>}
            <span className={styles.yearWords}>{memoryYearSummary(entry)}</span>
          </Link>
        </li>;
      })}
      {unwritten.length > 0 && <li className={styles.blankItem}><p className={styles.blankLine}>{unwrittenLabel(unwritten)}</p></li>}
    </ul>
  </nav>;
}

function ReadingText({ text, className }: { text: string; className: string }) {
  const body = useRef<HTMLParagraphElement>(null);
  const [clamped, setClamped] = useState(false);
  const [open, setOpen] = useState(false);
  useEffect(() => {
    const element = body.current;
    if (!element || open) return;
    const measure = () => setClamped(element.scrollHeight > element.clientHeight + 1);
    measure();
    const observer = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(measure);
    observer?.observe(element);
    return () => observer?.disconnect();
  }, [text, open]);
  return <>
    <p ref={body} className={cx(className, open && styles.isOpen)}>{text}</p>
    {(clamped || open) && <button type="button" className={cx("plain", styles.readMore)} aria-expanded={open} onClick={() => setOpen((value) => !value)}>
      {open ? "Show less" : "Read the rest"}{!open && icons.right}
    </button>}
  </>;
}

function ReadingLeaf({ entry, today }: { entry: MemoryYear; today: string }) {
  const journal = entry.items.find((item) => item.kind === "journal");
  const thoughts = entry.items.filter((item): item is Extract<MemoryItem, { kind: "thought" }> => item.kind === "thought");
  return <article className={cx("leaf", "leaf-perforated", styles.reading)} aria-labelledby="memory-reading-title">
    <p className={styles.corner}>Day {dayOfYear(entry.day)} of the year</p>
    <h2 id="memory-reading-title" className={styles.dateLine}>
      <span className={styles.yearNumeral}>{entry.year}</span>
      <span className={styles.yearMeta}>{weekdayOf(entry.day)} · {yearsAgoLabel(entry.day, today)}</span>
    </h2>
    {journal && <div className={styles.entry}>
      <p className={styles.entryKind}><span>Journal</span></p>
      <ReadingText text={markdownToPlain(journal.excerpt)} className={styles.entryText} />
    </div>}
    {thoughts.map((item) => <div key={item.id} className={styles.thought}>
      <p className={styles.entryKind}><span>{item.typeName}</span><time dateTime={item.createdAt}>{timeOf(item.createdAt)}</time></p>
      {item.title && <p className={styles.thoughtTitle}><strong>{thoughtLabel({ title: item.title, content: item.excerpt })}</strong></p>}
      {item.excerpt.trim() && <ReadingText text={markdownToPlain(item.excerpt)} className={styles.thoughtText} />}
      <Link href={memoryHref(item)} className={cx("plain", styles.thoughtLink)}>Open this thought{icons.right}</Link>
    </div>)}
    <footer className={styles.leafFoot}>
      <p className={styles.wordCount}>{memoryYearSummary(entry)}</p>
      <div className={styles.actions}>
        <Link href={`/journal/${entry.day}`} className={cx("button-link", "primary", styles.primary)}>Open that day<span className={styles.primaryIcon} aria-hidden="true">{icons.right}</span></Link>
        <Link href={`/journal/${today}`} className={cx("button-link", "plain")}>Write about it today{icons.right}</Link>
      </div>
    </footer>
  </article>;
}

function EmptyLeaf({ today, first }: { today: string; first: boolean }) {
  return <section className={cx("leaf", styles.emptyLeaf)} aria-labelledby="memories-empty-title">
    <h2 id="memories-empty-title" className={styles.emptyTitle}>{first ? "Nothing to look back on yet" : "Nothing from this day in earlier years"}</h2>
    <p className={styles.emptyText}>{first ? "Pages and thoughts show up here a week after you write them, and on their date a year later." : "Step to another date, or open one of your other days."}</p>
    {first && <p className={styles.emptyHint}>Every page you write today becomes one to come back to.</p>}
    <Link href={`/journal/${today}`} className={cx("button-link", "primary", styles.primary)}>Write today&apos;s page<span className={styles.primaryIcon} aria-hidden="true">{icons.right}</span></Link>
  </section>;
}

function OtherDays({ timeline, today, onLoadOlder, timelineRef }: { timeline: TimelineState; today: string; onLoadOlder?: () => void; timelineRef?: RefObject<HTMLDivElement | null> }) {
  const groups = appendMemoryPage([], timeline.items).groups;
  let itemIndex = 0;
  return <section className={styles.other} aria-labelledby="memories-other-title">
    <h2 id="memories-other-title" className={styles.otherTitle}>Other days</h2>
    <div ref={timelineRef} className={styles.otherDays} aria-busy={timeline.loading}>
      {groups.map(({ day, items }) => {
        const start = itemIndex;
        return <section key={start} className={styles.otherDay} aria-labelledby={`memory-day-${start}`}>
          <h3 id={`memory-day-${start}`} className={styles.otherDate} tabIndex={-1}>{longDay(day, today)}<span className={styles.otherAgo}>{yearsAgoLabel(day, today)}</span></h3>
          <ul className={styles.otherList}>
            {items.map((item) => {
              const index = itemIndex++;
              const titleOnly = item.kind === "thought" && item.title && !item.excerpt.trim() ? item.title : null;
              return <li key={index}>
                <Link id={`memory-item-${index}`} href={memoryHref(item)} className={styles.otherRow}>
                  <span className={styles.otherText}>
                    <span className={styles.otherKind}>
                      {item.kind === "thought" && item.title && !titleOnly
                        ? <><span className="visually-hidden">{item.typeName}, </span><strong>{thoughtLabel({ title: item.title, content: item.excerpt })}</strong></>
                        : <span>{item.kind === "journal" ? "Journal" : item.typeName}</span>}
                      {item.kind === "journal" && <><span aria-hidden="true">·</span><strong>{`${item.wordCount} ${item.wordCount === 1 ? "word" : "words"}`}</strong></>}
                      {item.kind === "thought" && <><span aria-hidden="true">·</span><time dateTime={item.createdAt}>{timeOf(item.createdAt)}</time></>}
                    </span>
                    <span className={styles.otherLine}>{titleOnly ?? markdownToPlain(item.excerpt)}</span>
                  </span>
                  <span className={styles.otherChevron} aria-hidden="true">{icons.right}</span>
                </Link>
              </li>;
            })}
          </ul>
        </section>;
      })}
    </div>
    <div className={styles.otherControls}>
      {timeline.error && <p className={styles.error} role="alert">{timeline.error}</p>}
      {(!timeline.loaded || timeline.cursor) && <button type="button" className="secondary" disabled={timeline.loading} onClick={onLoadOlder}>
        {timeline.loading ? "Loading older memories…" : timeline.error ? "Retry" : "Load older memories"}
      </button>}
    </div>
  </section>;
}

export function MemoriesView({ m, onPickDate, onRetryDay, onLoadOlder, timelineRef }: { m: MemoriesModel } & Handlers) {
  const years = memoryYears(m.day.items);
  const selected = memoryYearParam(m.year, years);
  const timelineEmpty = m.timeline.loaded && !m.timeline.items.length && !m.timeline.error;
  const dayEmpty = m.day.status === "ready" && !selected;
  const first = dayEmpty && timelineEmpty;
  const unwritten = unwrittenYears(years.map((entry) => entry.year), Number(m.date.slice(0, 4)));
  if (m.pending) return <div className={styles.page}>
    <Header today={m.today} date={m.date} onPickDate={onPickDate} />
    <div className={styles.pending} aria-busy="true"><p className={styles.loading} role="status">Loading memories…</p></div>
  </div>;
  return <div className={cx(styles.page, first && styles.pageSingle)}>
    <Header today={m.today} date={m.date} onPickDate={onPickDate} />
    {selected && <YearRail years={years} selected={selected} unwritten={unwritten} today={m.today} date={m.date} />}
    <div className={styles.leafArea} aria-busy={m.day.status === "loading"}>
      {m.day.status === "loading" && <p className={styles.loading} role="status">Loading memories…</p>}
      {m.day.status === "error" && <div className={styles.dayError}>
        <p className={styles.error} role="alert">{m.day.error}</p>
        <button type="button" className="secondary" onClick={onRetryDay}>Retry</button>
      </div>}
      {selected && <ReadingLeaf entry={selected} today={m.today} />}
      {dayEmpty && (m.timeline.loaded || m.timeline.error) && <EmptyLeaf today={m.today} first={first} />}
    </div>
    {!timelineEmpty && <OtherDays timeline={m.timeline} today={m.today} onLoadOlder={onLoadOlder} timelineRef={timelineRef} />}
  </div>;
}
