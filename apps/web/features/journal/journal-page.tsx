"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { useDaybook, useLocalToday } from "../../components/app-shell";
import { icons } from "../../components/icons";
import { PageHeading } from "../../components/page-heading";
import { TagList } from "../../components/tag-list";
import { useResetOn } from "../../components/use-reset-on";
import { calendarMonthDays, localDateString, localDayRange } from "../../lib/dates";
import { thoughtLabel } from "../../lib/search";
import { typeChipClass } from "../../lib/thoughts";
import type { Thought, ThoughtType } from "../../lib/types";
import { DayEditor } from "./day-editor";

export { applyJournalOnboardingStatus, countWords, journalContentAfterGet, putJournalEntry, resumeJournalDraft } from "./day-editor";

export function JournalPage({ date }: { date: string }) {
  const { api, setStatus } = useDaybook();
  const router = useRouter();
  const monthInput = useRef<HTMLInputElement>(null);
  const dateButton = useRef<HTMLButtonElement>(null);
  const picker = useRef<HTMLSpanElement>(null);
  const [pickerOpen, setPickerOpen] = useState(false);
  const today = useLocalToday(null);
  const [monthChoice, setMonthChoice] = useState({ date, month: date.slice(0, 7) });
  const [monthDates, setMonthDates] = useState<{ month: string; dates: string[] } | null>(null);
  const [markerRevision, setMarkerRevision] = useState(0);
  const [dayThoughts, setDayThoughts] = useState<{ date: string; thoughts: Thought[]; types: ThoughtType[] } | null>(null);
  const [thoughtsError, setThoughtsError] = useState("");
  const [thoughtsAttempt, setThoughtsAttempt] = useState(0);
  const month = monthChoice.date === date ? monthChoice.month : date.slice(0, 7);

  useResetOn([api, date, thoughtsAttempt], () => { setDayThoughts(null); setThoughtsError(""); });
  useEffect(() => {
    const controller = new AbortController();
    const { from, to } = localDayRange(date);
    Promise.all([
      api<Thought[]>(`/api/thoughts?from=${encodeURIComponent(from)}&to=${encodeURIComponent(to)}`, { signal: controller.signal }),
      api<ThoughtType[]>("/api/thought-types", { signal: controller.signal })
    ]).then(([thoughts, types]) => { if (!controller.signal.aborted) setDayThoughts({ date, thoughts, types }); })
      .catch((cause: Error) => { if (!controller.signal.aborted && cause.name !== "AbortError") setThoughtsError("Unable to load this day's thoughts."); });
    return () => controller.abort();
  }, [api, date, thoughtsAttempt]);

  useEffect(() => {
    const controller = new AbortController();
    api<string[]>(`/api/journal/month/${month}`, { signal: controller.signal })
      .then((dates) => { if (!controller.signal.aborted) setMonthDates({ month, dates }); })
      .catch((cause: Error) => {
        if (!controller.signal.aborted && cause.name !== "AbortError") setStatus("Unable to refresh calendar.", "error");
      });
    return () => controller.abort();
  }, [api, markerRevision, month, setStatus]);

  useEffect(() => {
    if (!pickerOpen) return;
    const outside = (event: PointerEvent) => { if (!picker.current?.contains(event.target as Node)) setPickerOpen(false); };
    const escape = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      setPickerOpen(false);
      dateButton.current?.focus();
    };
    document.addEventListener("pointerdown", outside);
    document.addEventListener("keydown", escape);
    return () => { document.removeEventListener("pointerdown", outside); document.removeEventListener("keydown", escape); };
  }, [pickerOpen]);

  const chooseMonth = (value: string) => {
    try { calendarMonthDays(value); setMonthChoice({ date, month: value }); }
    catch { setStatus("Invalid calendar month.", "error"); }
  };
  const shiftMonth = (offset: number) => {
    const next = new Date(`${month}-01T12:00:00`);
    next.setMonth(next.getMonth() + offset);
    chooseMonth(localDateString(next).slice(0, 7));
  };
  const goToDay = (offset: number) => {
    const target = new Date(`${date}T12:00:00`);
    target.setDate(target.getDate() + offset);
    router.push(`/journal/${localDateString(target)}`);
  };
  const openDay = (target: string) => { setPickerOpen(false); router.push(`/journal/${target}`); };
  const days = calendarMonthDays(month);
  const marked = new Set(monthDates?.month === month ? monthDates.dates : []);
  const yesterday = today ? localDateString(new Date(new Date(`${today}T12:00:00`).getTime() - 864e5)) : "";
  const when = !today ? "" : date === today ? "Today" : date === yesterday ? "Yesterday" : "";
  const day = new Date(`${date}T12:00:00`);
  // The date appears once, in the heading; the year only when it is not this year.
  const dayDate = day.toLocaleDateString(undefined, { month: "long", day: "numeric", ...(today && date.slice(0, 4) !== today.slice(0, 4) ? { year: "numeric" } : {}) });
  const recentDates = [...marked].sort().reverse().slice(0, 4);

  return <div className="journal-column" data-section="journal">
    <div className="page-bar journal-bar">
      <div className="page-title">
        <PageHeading key={date}><span className="tab" aria-hidden="true" />{day.toLocaleDateString(undefined, { weekday: "long" })}, <span className="h1-date">{dayDate}</span></PageHeading>
        {when && <p className="day-when">{when}</p>}
      </div>
      <div className="page-actions day-nav">
        <button type="button" className="icon-btn" aria-label="Previous day" onClick={() => goToDay(-1)}>{icons.left}</button>
        <span className="pop" ref={picker}>
          <button ref={dateButton} type="button" className="icon-btn day-pick" title="Choose a day" aria-expanded={pickerOpen} aria-controls="journal-picker" onClick={() => setPickerOpen(!pickerOpen)}>
            {icons.calendar}<span className="visually-hidden">{day.toLocaleDateString(undefined, { month: "short", day: "numeric" })}</span>
          </button>
          {pickerOpen && <div className="popover" id="journal-picker" role="group" aria-label="Choose a date">
            <div className="popover-head">
              <h2>{new Date(`${month}-01T12:00:00`).toLocaleDateString(undefined, { month: "long", year: "numeric" })}</h2>
              <div className="popover-nav">
                <button type="button" className="icon-btn flat" aria-label="Previous month" onClick={() => shiftMonth(-1)}>{icons.left}</button>
                <button type="button" className="icon-btn flat" aria-label="Next month" onClick={() => shiftMonth(1)}>{icons.right}</button>
              </div>
            </div>
            <label className="visually-hidden" htmlFor="journal-month">Calendar month</label>
            <input ref={monthInput} className="journal-month-input" id="journal-month" type="month" value={month} onChange={(event) => chooseMonth(event.target.value)} />
            <div className="calendar-weekdays" aria-hidden="true">{["S", "M", "T", "W", "T", "F", "S"].map((day, index) => <span key={index}>{day}</span>)}</div>
            <div className="calendar-days" role="group" aria-label={`Journal dates for ${month}`}>
              {Array.from({ length: days[0].weekday }, (_, index) => <span key={`space-${index}`} className="calendar-spacer" aria-hidden="true" />)}
              {days.map((day) => <button key={day.date} type="button" className={`calendar-day${marked.has(day.date) ? " has-entry" : ""}`} aria-label={`${day.date}${marked.has(day.date) ? ", journal entry" : ""}`} aria-current={day.date === date ? "date" : undefined} onClick={() => openDay(day.date)}>{day.day}</button>)}
            </div>
            {recentDates.length > 0 && <>
              <p className="label popover-gap">Recent entries</p>
              {recentDates.map((recent) => <button key={recent} type="button" className="row-button" onClick={() => openDay(recent)}>{new Date(`${recent}T12:00:00`).toLocaleDateString(undefined, { weekday: "short", month: "short", day: "numeric" })}</button>)}
            </>}
          </div>}
        </span>
        <button type="button" className="icon-btn" aria-label="Next day" disabled={!today || date >= today} onClick={() => goToDay(1)}>{icons.right}</button>
        {today && date !== today && <button type="button" className="ghost" onClick={() => router.push(`/journal/${today}`)}>Back to today</button>}
      </div>
    </div>
    <DayEditor date={date} onSaved={() => setMarkerRevision((revision) => revision + 1)} />
    {thoughtsError && <div role="alert" className="journal-load-error"><p>{thoughtsError}</p><button type="button" onClick={() => setThoughtsAttempt((value) => value + 1)}>Retry thoughts</button></div>}
    {dayThoughts?.date === date && dayThoughts.thoughts.length > 0 && <section className="sheet day-thoughts" data-section="thoughts" aria-labelledby="day-thoughts-heading">
      <h2 id="day-thoughts-heading"><span className="tab" aria-hidden="true" />Thoughts from this day</h2>
      <ul className="list">
        {dayThoughts.thoughts.map((thought) => <li key={thought.id}>
          <Link className="row-link" href={`/thoughts/${thought.id}`}><span className={`chip ${typeChipClass(dayThoughts.types, thought.typeId)}`}>{thought.typeName}</span><span className="ellipsis">{thoughtLabel(thought)}</span></Link>
          <TagList text={`${thought.title ?? ""} ${thought.content}`} />
        </li>)}
      </ul>
    </section>}
  </div>;
}
