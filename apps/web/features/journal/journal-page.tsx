"use client";

import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { useDaybook } from "../../components/app-shell";
import { PageHeading } from "../../components/page-heading";
import { calendarMonthDays, dailyPrompt, localDateString } from "../../lib/dates";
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
  const { api, userId, setStatus } = useDaybook();
  const router = useRouter();
  const monthInput = useRef<HTMLInputElement>(null);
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
  const month = monthChoice.date === date ? monthChoice.month : date.slice(0, 7);
  const isToday = today === date;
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
      setMarkerRevision((revision) => revision + 1);
    },
    (status) => {
      setSaveStatus(status);
      setStatus(status, status === "Save failed" ? "error" : status === "Saved securely" ? "success" : "default");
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

  const chooseMonth = (value: string) => {
    try { calendarMonthDays(value); setMonthChoice({ date, month: value }); }
    catch { setStatus("Invalid calendar month.", "error"); }
  };
  const shiftMonth = (offset: number) => {
    const next = new Date(`${month}-01T12:00:00`);
    next.setMonth(next.getMonth() + offset);
    chooseMonth(localDateString(next).slice(0, 7));
  };
  const previousDay = () => {
    const previous = new Date(`${date}T12:00:00`);
    previous.setDate(previous.getDate() - 1);
    router.push(`/journal/${localDateString(previous)}`);
  };
  const days = calendarMonthDays(month);
  const marked = new Set(monthDates?.month === month ? monthDates.dates : []);
  const ready = loadedDate === date && !!saver;
  const wordCount = ready && content.trim() ? content.trim().split(/\s+/).length : 0;

  return <>
    <PageHeading key={date}><span className="journal-page-heading">Journal</span></PageHeading>
    <p className="page-intro journal-page-intro">A quiet place for whatever today holds.</p>
    <div className="journal-layout">
      <aside className="journal-left-rail" aria-label="Journal calendar">
        <section className="journal-calendar-card">
          <div className="journal-calendar-header">
            <h2>{new Date(`${month}-01T12:00:00`).toLocaleDateString(undefined, { month: "long", year: "numeric" })}</h2>
            <div className="journal-calendar-controls">
              <button type="button" className="journal-icon-button" aria-label="Previous month" onClick={() => shiftMonth(-1)}>‹</button>
              <button type="button" className="journal-icon-button" aria-label="Next month" onClick={() => shiftMonth(1)}>›</button>
            </div>
          </div>
          <label className="visually-hidden" htmlFor="journal-month">Calendar month</label>
          <input ref={monthInput} className="journal-month-input" id="journal-month" type="month" value={month} onChange={(event) => chooseMonth(event.target.value)} />
          <div className="calendar-weekdays" aria-hidden="true">{["S", "M", "T", "W", "T", "F", "S"].map((day, index) => <span key={index}>{day}</span>)}</div>
          <div className="calendar-days" role="group" aria-label={`Journal dates for ${month}`}>
            {Array.from({ length: days[0].weekday }, (_, index) => <span key={`space-${index}`} className="calendar-spacer" aria-hidden="true" />)}
            {days.map((day) => <button key={day.date} type="button" className={`calendar-day${marked.has(day.date) ? " has-entry" : ""}`} aria-label={`${day.date}${marked.has(day.date) ? ", journal entry" : ""}`} aria-current={day.date === date ? "date" : undefined} onClick={() => router.push(`/journal/${day.date}`)}>{day.day}</button>)}
          </div>
        </section>
      </aside>
      <section className="writing-surface journal-editor-card" aria-labelledby="journal-prompt">
        <div className="journal-editor-header">
          <h2>{new Date(`${date}T12:00:00`).toLocaleDateString(undefined, { weekday: "short", month: "long", day: "numeric", year: "numeric" })}</h2>
          <div className="journal-editor-controls">
            <button type="button" className="journal-icon-button" aria-label="Previous day" onClick={previousDay}>‹</button>
            <button type="button" onClick={() => router.push(`/journal/${localDateString()}`)}>Today</button>
            <button type="button" className="journal-icon-button" aria-label="Choose calendar month" onClick={() => { if (monthInput.current?.showPicker) monthInput.current.showPicker(); else monthInput.current?.focus(); }}>⋮</button>
          </div>
        </div>
        {isToday && <div className="journal-guidance">
          {showOnboarding && <section className="journal-onboarding" aria-labelledby="journal-onboarding-heading">
            <h3 id="journal-onboarding-heading">Welcome to Daybook</h3>
            <p>Begin with one honest line. Your journal can grow from there.</p>
            <div className="journal-onboarding-actions">
              <button type="button" className="primary" onClick={() => editor.current?.focus()}>Start writing</button>
              <button type="button" onClick={() => { sessionStorage.setItem(onboardingKey, "1"); setShowOnboarding(false); editor.current?.focus(); }}>Not now</button>
            </div>
          </section>}
          <section className="journal-daily-prompt" aria-labelledby="daily-prompt-heading">
            <h3 id="daily-prompt-heading">Today’s reflection</h3><p>{dailyPrompt(date)}</p>
          </section>
        </div>}
        {error && <div role="alert" className="journal-load-error"><p>{error}</p><button type="button" onClick={() => setAttempt((value) => value + 1)}>Retry journal</button></div>}
        {!ready && !error && <p role="status">Loading journal…</p>}
        <label className="journal-editor-prompt" id="journal-prompt" htmlFor="journal-content">What’s on your mind today?</label>
        <textarea ref={editor} id="journal-content" rows={16} value={ready ? content : ""} disabled={!ready} onChange={(event) => { setContent(event.target.value); saver?.input(event.target.value); }} />
        <div className="editor-footer journal-editor-toolbar">
          <p className="word-count">{wordCount} words</p>
          <button type="button" className="primary journal-save-button" disabled={!ready} onClick={() => { void saver?.flush(); }}>Save entry</button>
          {saveStatus === "Save failed" && <button type="button" onClick={() => { void saver?.flush(); }}>Retry save</button>}
        </div>
        <p className="journal-editor-note">You don’t have to make it perfect. Just make it yours.</p>
      </section>
    </div>
  </>;
}
