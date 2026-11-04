"use client";

import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { useDaybook } from "../../components/app-shell";
import { icons } from "../../components/icons";
import { PageHeading } from "../../components/page-heading";
import { calendarMonthDays, dailyPrompt, localDateString } from "../../lib/dates";
import { readPromptOffset, writePromptOffset } from "../../lib/prompt-shuffle";
import type { JournalEntry } from "../../lib/types";
import { useAutosave } from "./use-autosave";

export function journalContentAfterGet(loadedDate: string, date: string, content: string, entry: string, draft: string | null): string {
  return loadedDate === date ? content : draft ?? entry;
}

export async function applyJournalOnboardingStatus(
  request: Promise<{ hasEntries: boolean }>,
  isCurrent: () => boolean,
  canShow: () => boolean,
  setVisible: (visible: boolean) => void
): Promise<void> {
  const { hasEntries } = await request;
  if (isCurrent()) setVisible(!hasEntries && canShow());
}

export function JournalPage({ date }: { date: string }) {
  const { api, userId, setStatus, setTodayWritten } = useDaybook();
  const router = useRouter();
  const monthInput = useRef<HTMLInputElement>(null);
  const dateButton = useRef<HTMLButtonElement>(null);
  const picker = useRef<HTMLSpanElement>(null);
  const [pickerOpen, setPickerOpen] = useState(false);
  const editor = useRef<HTMLTextAreaElement>(null);
  const savedKeys = useRef(new Set<string>());
  const [today, setToday] = useState<string | null>(null);
  const [monthChoice, setMonthChoice] = useState({ date, month: date.slice(0, 7) });
  const [monthDates, setMonthDates] = useState<{ month: string; dates: string[] } | null>(null);
  const [markerRevision, setMarkerRevision] = useState(0);
  const [loadedDate, setLoadedDate] = useState("");
  const [content, setContent] = useState("");
  const [error, setError] = useState("");
  const [attempt, setAttempt] = useState(0);
  const [showOnboarding, setShowOnboarding] = useState(false);
  const [saveStatus, setSaveStatus] = useState("");
  const [offset, setOffset] = useState(0);
  const month = monthChoice.date === date ? monthChoice.month : date.slice(0, 7);
  const isToday = today === date;
  useEffect(() => {
    if (today) try { setOffset(readPromptOffset(localStorage, userId, today)); } catch {}
  }, [userId, today]);
  const onboardingKey = `daybook:${userId}:journal-onboarding-dismissed`;
  const draftKey = `daybook:${userId}:journal:${date}`;

  useEffect(() => {
    let timer: ReturnType<typeof setTimeout>;
    const update = () => {
      setToday(localDateString());
      const midnight = new Date();
      midnight.setHours(24, 0, 0, 0);
      timer = setTimeout(update, midnight.valueOf() - Date.now());
    };
    update();
    return () => clearTimeout(timer);
  }, []);

  const saver = useAutosave(
    draftKey,
    async (value) => {
      await api<JournalEntry>(`/api/journal/${date}`, {
        method: "PUT", headers: { "content-type": "application/json" }, body: JSON.stringify({ content: value })
      });
      if (value.trim()) { savedKeys.current.add(draftKey); setShowOnboarding(false); }
      if (date === localDateString()) setTodayWritten(value.trim() !== "");
      setMarkerRevision((revision) => revision + 1);
    },
    (status) => {
      setSaveStatus(status);
      // Only a failure pops the toast; saving and saved show inline in the footer.
      setStatus(status === "Save failed" ? status : "", status === "Save failed" ? "error" : "default");
    }
  );

  useEffect(() => {
    if (!saver) return;
    const controller = new AbortController();
    setError("");
    setLoadedDate("");
    setSaveStatus("");
    api<JournalEntry>(`/api/journal/${date}`, { signal: controller.signal }).then((entry) => {
      if (controller.signal.aborted) return;
      const draft = saver.restore();
      setContent((current) => journalContentAfterGet(loadedDate, date, current, entry.content, draft));
      setLoadedDate(date);
      if (draft !== null) {
        setSaveStatus("Save failed");
        setStatus("Save failed", "error");
      }
    }).catch((cause: Error) => {
      if (!controller.signal.aborted && cause.name !== "AbortError") setError(cause.message || "Unable to load journal entry.");
    });
    return () => controller.abort();
  }, [api, attempt, date, saver, setStatus]);

  useEffect(() => {
    if (!today || date !== today) { setShowOnboarding(false); return; }
    const controller = new AbortController();
    void applyJournalOnboardingStatus(
      api<{ hasEntries: boolean }>("/api/journal/status", { signal: controller.signal }),
      () => !controller.signal.aborted,
      () => !savedKeys.current.has(draftKey) && sessionStorage.getItem(onboardingKey) !== "1",
      setShowOnboarding
    ).catch(() => {});
    return () => controller.abort();
  }, [api, date, draftKey, onboardingKey, today]);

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
    if (!saver) return;
    const warn = (event: BeforeUnloadEvent) => {
      if (saver.hasPending()) { event.preventDefault(); event.returnValue = ""; }
    };
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [saver]);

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
  const ready = loadedDate === date && !!saver;
  const yesterday = today ? localDateString(new Date(new Date(`${today}T12:00:00`).getTime() - 864e5)) : "";
  const subtitle = !today ? "" : date === today ? "Today" : date === yesterday ? "Yesterday" : new Date(`${date}T12:00:00`).toLocaleDateString(undefined, { weekday: "long" });
  const recentDates = [...marked].sort().reverse().slice(0, 4);
  const wordCount = ready && content.trim() ? content.trim().split(/\s+/).length : 0;

  return <div className="journal-column">
    <div className="page-bar s-journal">
      <div className="page-title">
    <PageHeading key={date}>{new Date(`${date}T12:00:00`).toLocaleDateString(undefined, { weekday: "long", month: "long", day: "numeric" })}</PageHeading>
    <p className="sub">{subtitle && `${subtitle}, ${date.slice(0, 4)}`}</p>
      </div>
      <div className="page-actions">
        <button type="button" className="icon-btn" aria-label="Previous day" onClick={() => goToDay(-1)}>{icons.left}</button>
        <span className="pop" ref={picker}>
          <button ref={dateButton} type="button" className="ghost" aria-expanded={pickerOpen} aria-controls="journal-picker" onClick={() => setPickerOpen(!pickerOpen)}>
            {icons.calendar}{new Date(`${date}T12:00:00`).toLocaleDateString(undefined, { month: "short", day: "numeric" })}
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
    <article className="paper s-journal">
      {isToday && showOnboarding && <section className="journal-onboarding" aria-labelledby="journal-onboarding-heading">
        <h2 id="journal-onboarding-heading">Welcome to Daybook</h2>
        <p>Begin with one honest line. Your journal can grow from there.</p>
        <div className="journal-onboarding-actions">
          <button type="button" className="primary" onClick={() => editor.current?.focus()}>Start writing</button>
          <button type="button" onClick={() => { sessionStorage.setItem(onboardingKey, "1"); setShowOnboarding(false); editor.current?.focus(); }}>Not now</button>
        </div>
      </section>}
      {isToday && <div className="prompt"><span>Today&rsquo;s prompt</span><p aria-live="polite">{dailyPrompt(date, offset)}</p><button type="button" className="ghost" onClick={() => { setOffset(offset + 1); try { writePromptOffset(localStorage, userId, date, offset + 1); } catch {} }}>Different prompt</button></div>}
      {error && <div role="alert" className="journal-load-error"><p>{error}</p><button type="button" onClick={() => setAttempt((value) => value + 1)}>Retry journal</button></div>}
      {!ready && !error && <p role="status" className="note">Loading journal…</p>}
      <label className="visually-hidden" id="journal-prompt" htmlFor="journal-content">What’s on your mind today?</label>
      <textarea ref={editor} id="journal-content" rows={16} placeholder={isToday ? "Begin with one honest line." : "Nothing written this day yet."} value={ready ? content : ""} disabled={!ready} onChange={(event) => { setContent(event.target.value); saver?.input(event.target.value); }} />
      <footer className="paper-foot">
        <span>{wordCount} {wordCount === 1 ? "word" : "words"}</span>
        {wordCount > 0 && <span>{Math.max(1, Math.round(wordCount / 200))} min read</span>}
        <span className="saved" role="status">{saveStatus === "Saving" ? "Saving…" : saveStatus === "Saved securely" ? <>{icons.check}Saved</> : saveStatus === "Save failed" ? "Not saved" : ""}</span>
        {saveStatus === "Save failed" && <button type="button" onClick={() => { void saver?.flush(); }}>Retry save</button>}
      </footer>
    </article>
  </div>;
}
