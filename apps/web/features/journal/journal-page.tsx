"use client";

import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { useDaybook, useLocalToday } from "../../components/app-shell";
import { DraftConflict } from "../../components/draft-conflict";
import { EditorMode, type EditorView } from "../../components/editor-mode";
import { icons } from "../../components/icons";
import { Markdown } from "../../components/markdown";
import { PageHeading } from "../../components/page-heading";
import { TagList } from "../../components/tag-list";
import { parseTags } from "../../lib/tags";
import Link from "next/link";
import { checkAccount } from "../../lib/api";
import { accountChanged, saveFailureMessage } from "../../lib/autosave";
import { calendarMonthDays, dailyPrompt, localDateString, localDayRange } from "../../lib/dates";
import { removeDraft, restoredDraftState } from "../../lib/drafts";
import { usePromptOffset } from "../../components/use-prompt-offset";
import { useResetOn } from "../../components/use-reset-on";
import { thoughtLabel } from "../../lib/search";
import { typeChipClass } from "../../lib/thoughts";
import type { JournalEntry, JournalVersion, Thought, ThoughtType } from "../../lib/types";
import { useAutosave } from "./use-autosave";
import { VersionHistoryDialog } from "./version-history-dialog";

export function journalContentAfterGet(loadedDate: string, date: string, content: string, entry: string, draft: string | null): string {
  return loadedDate === date ? content : draft ?? entry;
}

// The flag is read before the request and cleared only after a save that carried it, so a request set mid-save still reaches the next one.
export async function putJournalEntry(
  put: (body: { content: string; base: string; snapshot: boolean }) => Promise<JournalEntry>,
  value: string,
  base: { current: string },
  forceSnapshot: { current: boolean },
  // False once the user has moved to another day, whose own load owns base.
  isCurrent: () => boolean = () => true
): Promise<JournalEntry> {
  const snap = forceSnapshot.current;
  const saved = await put({ content: value, base: base.current, snapshot: snap });
  if (isCurrent()) base.current = saved.updatedAt ?? "";
  if (snap) forceSnapshot.current = false;
  return saved;
}

export const countWords = (text: string) => text.trim() ? text.trim().split(/\s+/).length : 0;

export function resumeJournalDraft(forceSnapshot: { current: boolean }, saver: { flush(): Promise<void> }) {
  forceSnapshot.current = true;
  return saver.flush();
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
  const today = useLocalToday(null);
  const [monthChoice, setMonthChoice] = useState({ date, month: date.slice(0, 7) });
  const [monthDates, setMonthDates] = useState<{ month: string; dates: string[] } | null>(null);
  const [markerRevision, setMarkerRevision] = useState(0);
  const [loadedDate, setLoadedDate] = useState("");
  const [content, setContent] = useState("");
  const [error, setError] = useState("");
  const [attempt, setAttempt] = useState(0);
  const [showOnboarding, setShowOnboarding] = useState(false);
  const [saveStatus, setSaveStatus] = useState("");
  const base = useRef("");
  const dateRef = useRef(date);
  const forceSnapshot = useRef(false);
  const [conflict, setConflict] = useState<string | null>(null);
  const [historyOpen, setHistoryOpen] = useState(false);
  const [view, setView] = useState<EditorView>("write");
  const historyButton = useRef<HTMLButtonElement>(null);
  // text: null while the replaced text loads, false when that fetch failed.
  const [otherDevice, setOtherDevice] = useState<{ date: string; text: string | null | false } | null>(null);
  const [offset, nextPrompt] = usePromptOffset(userId, today);
  const [dayThoughts, setDayThoughts] = useState<{ date: string; thoughts: Thought[]; types: ThoughtType[] } | null>(null);
  const [thoughtsError, setThoughtsError] = useState("");
  const [thoughtsAttempt, setThoughtsAttempt] = useState(0);
  const month = monthChoice.date === date ? monthChoice.month : date.slice(0, 7);
  const isToday = today === date;
  // The restore button is the page's primary action while it shows, so onboarding's Start writing steps aside.
  const restorePending = otherDevice?.date === date && otherDevice.text !== false;
  const onboardingKey = `daybook:${userId}:journal-onboarding-dismissed`;
  const draftKey = `daybook:${userId}:journal:${date}`;

  const saver = useAutosave(
    draftKey,
    async (value) => {
      const saved = await putJournalEntry((body) => api<JournalEntry>(`/api/journal/${date}`, {
        method: "PUT", headers: { "content-type": "application/json" }, body: JSON.stringify(body)
      }), value, base, forceSnapshot, () => dateRef.current === date);
      if (saved.otherDevice) {
        setOtherDevice({ date, text: null });
        const keep = (text: string | false) => setOtherDevice((current) => current?.date === date ? { date, text } : current);
        api<JournalVersion[]>(`/api/journal/versions/${date}`).then((list) => keep(list[0]?.content ?? false), () => keep(false));
      }
      if (value.trim()) { savedKeys.current.add(draftKey); setShowOnboarding(false); }
      if (date === localDateString()) setTodayWritten(value.trim() !== "");
      setMarkerRevision((revision) => revision + 1);
    },
    (status, error) => {
      setSaveStatus(status);
      // Only a failure pops the toast; saving and saved show inline in the footer.
      setStatus(status === "Save failed" ? saveFailureMessage(error) : status === "Account changed" ? accountChanged : "", status === "Save failed" || status === "Account changed" ? "error" : "default");
    },
    { base: () => base.current, verify: () => checkAccount(userId) }
  );

  // A new load clears the previous one's state in the render that starts it.
  useResetOn([api, attempt, date, draftKey, saver], () => {
    if (!saver) return;
    setError("");
    setLoadedDate("");
    setSaveStatus("");
    setConflict(null);
    setOtherDevice(null);
  });
  useEffect(() => {
    forceSnapshot.current = false;
    dateRef.current = date;
    if (!saver) return;
    const controller = new AbortController();
    api<JournalEntry>(`/api/journal/${date}`, { signal: controller.signal }).then((entry) => {
      if (controller.signal.aborted) return;
      base.current = entry.updatedAt ?? "";
      const draft = saver.restore();
      // A draft written against an older server version must not overwrite newer text without the user choosing.
      const resume = draft !== null && restoredDraftState(localStorage.getItem(`${draftKey}:base`), entry.updatedAt, entry.content) === "resume";
      setContent((current) => journalContentAfterGet(loadedDate, date, current, entry.content, resume ? draft : null));
      setLoadedDate(date);
      if (resume) void resumeJournalDraft(forceSnapshot, saver);
      else if (draft !== null) setConflict(draft);
    }).catch((cause: Error) => {
      if (!controller.signal.aborted && cause.name !== "AbortError") setError(cause.message || "Unable to load journal entry.");
    });
    return () => controller.abort();
    // eslint-disable-next-line react-hooks/exhaustive-deps -- loadedDate is read as it was when this load began; as a dependency it would refetch forever, because this effect sets it
  }, [api, attempt, date, draftKey, saver]);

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

  useResetOn([api, date, draftKey, onboardingKey, today], () => { if (!today || date !== today) setShowOnboarding(false); });
  useEffect(() => {
    if (!today || date !== today) return;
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
  const ready = loadedDate === date && !!saver && conflict === null;
  const yesterday = today ? localDateString(new Date(new Date(`${today}T12:00:00`).getTime() - 864e5)) : "";
  const subtitle = !today ? "" : date === today ? "Today" : date === yesterday ? "Yesterday" : new Date(`${date}T12:00:00`).toLocaleDateString(undefined, { weekday: "long" });
  const recentDates = [...marked].sort().reverse().slice(0, 4);
  const wordCount = ready ? countWords(content) : 0;
  const canRestore = saveStatus === "" || saveStatus === "Saved securely";
  // Restore and "Load the other text" go through the normal autosaver; the snapshot keeps the replaced text as a version.
  const restoreText = async (text: string) => {
    if (!saver) return;
    forceSnapshot.current = true;
    setContent(text);
    saver.input(text);
    await saver.flush();
  };
  const closeHistory = () => { setHistoryOpen(false); historyButton.current?.focus(); };

  return <div className="journal-column">
    <div className="page-bar">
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
        <button ref={historyButton} type="button" className="ghost" aria-haspopup="dialog" disabled={!ready} onClick={() => setHistoryOpen(true)}>Version history</button>
      </div>
    </div>
    <article className="paper">
      {isToday && showOnboarding && !restorePending && <section className="journal-onboarding" aria-labelledby="journal-onboarding-heading">
        <h2 id="journal-onboarding-heading">Welcome to Dearo</h2>
        <p>Your journal is private to your account. It saves as you type.</p>
        <div className="journal-onboarding-actions">
          <button type="button" className="primary" onClick={() => { setView("write"); requestAnimationFrame(() => editor.current?.focus()); }}>Start writing</button>
          <button type="button" onClick={() => { sessionStorage.setItem(onboardingKey, "1"); setShowOnboarding(false); editor.current?.focus(); }}>Not now</button>
        </div>
      </section>}
      {isToday && <section className="prompt-card" aria-label="Today’s prompt">
        <p className="prompt-text" aria-live="polite">{dailyPrompt(date, offset)}</p>
        <button type="button" className="ghost" onClick={nextPrompt}>Different prompt</button>
      </section>}
      {error && <div role="alert" className="journal-load-error"><p>{error}</p><button type="button" onClick={() => setAttempt((value) => value + 1)}>Retry journal</button></div>}
      {!ready && !error && conflict === null && <p role="status" className="note">Loading journal…</p>}
      {conflict !== null && <DraftConflict text={conflict}
        onKeep={() => { removeDraft(localStorage, draftKey); setConflict(null); }}
        onUse={() => {
          setContent(conflict);
          // Recording the current base keeps a later kill from showing the same conflict again.
          localStorage.setItem(`${draftKey}:base`, base.current);
          setConflict(null);
          forceSnapshot.current = true;
          void saver?.flush();
        }}
        onAppend={content.trim() ? () => {
          // Both texts stay: the saved version first, then this device's text, as one save.
          const merged = `${content.trimEnd()}\n\n${conflict.trim()}`;
          setContent(merged);
          localStorage.setItem(`${draftKey}:base`, base.current);
          setConflict(null);
          saver?.input(merged);
          void saver?.flush();
        } : undefined} />}
      <EditorMode view={view} disabled={!ready} onChange={(next) => { setView(next); if (next === "write") requestAnimationFrame(() => editor.current?.focus()); }} />
      <label className="visually-hidden" id="journal-prompt" htmlFor="journal-content">What’s on your mind today?</label>
      <textarea ref={editor} id="journal-content" rows={16} hidden={view === "read"} placeholder={isToday ? "Begin with one honest line." : "Nothing written this day yet."} value={loadedDate === date ? content : ""} disabled={!ready} onChange={(event) => { setContent(event.target.value); saver?.input(event.target.value); }} />
      {view === "read" && (ready && loadedDate === date && content.trim() ? <Markdown className="paper-read" text={content} /> : <p className="note paper-read-empty">Nothing written this day yet.</p>)}
      <footer className="paper-foot">
        <span>{wordCount} {wordCount === 1 ? "word" : "words"}</span>
        {wordCount > 0 && <span>{Math.max(1, Math.round(wordCount / 200))} min read</span>}
        <span className="saved" role="status">{saveStatus === "Saving" ? "Saving…" : saveStatus === "Saved securely" ? <>{icons.check}Saved</> : saveStatus === "Save failed" ? "Not saved" : saveStatus === "Offline" ? "Can't reach Dearo. Kept on this device, will retry" : saveStatus === "Account changed" ? accountChanged : saveStatus === "Outdated" ? "Reload to continue" : ""}</span>
        {saveStatus === "Save failed" && <button type="button" onClick={() => { void saver?.flush(); }}>Retry save</button>}
      </footer>
      {otherDevice?.date === date && <div role="status" className="note other-device-note">
        <p>This day was also edited on another device or tab. The text it replaced is in Version history.</p>
        {otherDevice.text !== false && <button type="button" className="primary" disabled={otherDevice.text === null || !canRestore} onClick={async () => {
          if (typeof otherDevice.text !== "string") return;
          await restoreText(otherDevice.text);
          setOtherDevice(null);
          requestAnimationFrame(() => editor.current?.focus());
        }}>Load the other text</button>}
        <button type="button" onClick={() => setHistoryOpen(true)}>View</button>
        <button type="button" onClick={() => setOtherDevice(null)}>Dismiss</button>
      </div>}
      {ready && parseTags(content).length > 0 && <p className="tags-in"><span>Tags in this entry</span><TagList text={content} /></p>}
    </article>
    {historyOpen && <VersionHistoryDialog api={api} date={date} canRestore={canRestore} onClose={closeHistory} onRestore={async (text) => {
      await restoreText(text);
      setHistoryOpen(false);
      requestAnimationFrame(() => editor.current?.focus());
    }} />}
    {thoughtsError && <div role="alert" className="journal-load-error"><p>{thoughtsError}</p><button type="button" onClick={() => setThoughtsAttempt((value) => value + 1)}>Retry thoughts</button></div>}
    {dayThoughts?.date === date && dayThoughts.thoughts.length > 0 && <section className="card" aria-labelledby="day-thoughts-heading">
      <h2 id="day-thoughts-heading">Thoughts from this day</h2>
      <ul className="list">
        {dayThoughts.thoughts.map((thought) => <li key={thought.id}>
          <Link className="row-link" href={`/thoughts/${thought.id}`}><span className={`chip ${typeChipClass(dayThoughts.types, thought.typeId)}`}>{thought.typeName}</span><span className="ellipsis">{thoughtLabel(thought)}</span></Link>
          <TagList text={`${thought.title ?? ""} ${thought.content}`} />
        </li>)}
      </ul>
    </section>}
  </div>;
}
