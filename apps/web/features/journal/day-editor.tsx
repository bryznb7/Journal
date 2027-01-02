"use client";

import Link from "next/link";
import { useEffect, useId, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { useNowment, useLocalToday } from "../../components/app-shell";
import { DraftConflict } from "../../components/draft-conflict";
import { EditorMode, type EditorView } from "../../components/editor-mode";
import { FormatGuide } from "../../components/format-guide";
import { icons } from "../../components/icons";
import { Markdown } from "../../components/markdown";
import { MediaStrip } from "../../components/media-strip";
import { PlaceControl } from "../../components/place-control";
import type { Place } from "../../lib/place";
import { PageHeading } from "../../components/page-heading";
import { TagList } from "../../components/tag-list";
import { usePromptOffset } from "../../components/use-prompt-offset";
import { useResetOn } from "../../components/use-reset-on";
import { checkAccount, unreachable } from "../../lib/api";
import { accountChanged, saveFailureMessage } from "../../lib/autosave";
import { entryWords, isBlankEntry } from "../../lib/dashboard-stats";
import { dailyPrompt, localDateString, longDay, monthYear, weekdayOf } from "../../lib/dates";
import { removeDraft, restoredDraftState } from "../../lib/drafts";
import { keptDay } from "../../lib/kept-reads";
import { parseTags } from "../../lib/tags";
import type { JournalEntry, JournalVersionPreview } from "../../lib/types";
import { loadLatestVersionText, loadVersionPreviews } from "../../lib/versions";
import { leafIcons } from "./leaf-icons";
import { dayOfYear, daysInYear, isoWeek, shiftDate } from "./leaf-date";
import { useAutosave } from "./use-autosave";
import { useDismiss } from "./use-dismiss";
import { VersionHistoryDialog } from "./version-history-dialog";
import styles from "./day-editor.module.css";

export async function putJournalEntry(
  put: (body: { content: string; base: string; snapshot: boolean }) => Promise<JournalEntry>,
  value: string,
  base: { current: string },
  forceSnapshot: { current: boolean },
  isCurrent: () => boolean = () => true
): Promise<JournalEntry> {
  const snap = forceSnapshot.current;
  const saved = await put({ content: value, base: base.current, snapshot: snap });
  if (isCurrent()) base.current = saved.updatedAt ?? "";
  if (snap) forceSnapshot.current = false;
  return saved;
}

export const countWords = entryWords;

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

export type DayHistory = {
  versions: JournalVersionPreview[] | null;
  failed: boolean;
  ready: boolean;
  retry(): void;
  preview(id: number): void;
};

export type DayDetails = { tags: string[]; history: DayHistory; checking: boolean };


function FormatHelp() {
  const details = useRef<HTMLDetailsElement>(null);
  useDismiss(details);
  return <details ref={details} className={styles.popover}>
    <summary className={`plain ${styles.tool}`}>
      {leafIcons.format}
      <span className={styles.wideLabel}>Formatting</span>
      <span className={styles.narrowLabel}>Format</span>
      <span className={styles.chevron}>{leafIcons.chevronDown}</span>
    </summary>
    <div className={styles.popPanel}>
      <FormatGuide />
    </div>
  </details>;
}

let homeFocusUsed = false;

export function DayEditor({ date, variant = "page", onSaved, onSettled, margin }: {
  date: string;
  variant?: "page" | "home";
  onSaved?: (date: string, content: string) => void;
  onSettled?: (date: string) => void;
  margin?: (details: DayDetails) => ReactNode;
}) {
  const { api, kept, userId, setStatus, setTodayWritten, claimDay } = useNowment();
  const editor = useRef<HTMLTextAreaElement>(null);
  const savedKeys = useRef(new Set<string>());
  const today = useLocalToday(null);
  const [loadedDate, setLoadedDate] = useState("");
  const [place, setPlace] = useState<Place | null>(null);
  const [content, setContent] = useState("");
  const [error, setError] = useState("");
  const [unchecked, setUnchecked] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const [showOnboarding, setShowOnboarding] = useState(false);
  const [statusDate, setStatusDate] = useState("");
  const [shown, setShown] = useState(false);
  const [saveStatus, setSaveStatus] = useState("");
  const base = useRef("");
  const dateRef = useRef(date);
  const forceSnapshot = useRef(false);
  const [conflict, setConflict] = useState<string | null>(null);
  const [history, setHistory] = useState<{ at: number | null; opener: HTMLElement | null } | null>(null);
  const [versionList, setVersionList] = useState<{ date: string; list: JournalVersionPreview[] | null; failed: boolean }>({ date: "", list: null, failed: false });
  const [versionsRevision, setVersionsRevision] = useState(0);
  const [undo, setUndo] = useState<{ date: string; text: string } | null>(null);
  const [view, setView] = useState<EditorView>("write");
  const [otherDevice, setOtherDevice] = useState<{ date: string; text: string | null | false } | null>(null);
  const [offset, nextPrompt] = usePromptOffset(userId, today);
  const focused = useRef(false);
  const ids = useId();
  const isToday = today === date;
  const home = variant === "home";
  const restorePending = otherDevice?.date === date && otherDevice.text !== false;
  const onboardingKey = `nowment:${userId}:journal-onboarding-dismissed`;
  const draftKey = `nowment:${userId}:journal:${date}`;

  const saver = useAutosave(
    draftKey,
    async (value) => {
      const saved = await putJournalEntry((body) => kept.api<JournalEntry>(`/api/journal/${date}`, {
        method: "PUT", headers: { "content-type": "application/json" }, body: JSON.stringify(body)
      }), value, base, forceSnapshot, () => dateRef.current === date);
      if (saved.otherDevice) {
        setOtherDevice({ date, text: null });
        setVersionsRevision((revision) => revision + 1);
        const keep = (text: string | false) => setOtherDevice((current) => current?.date === date ? { date, text } : current);
        loadLatestVersionText(api, date).then(keep, () => keep(false));
      }
      if (!isBlankEntry(value)) { savedKeys.current.add(draftKey); setShowOnboarding(false); }
      if (date === localDateString()) setTodayWritten(!isBlankEntry(value));
      onSaved?.(date, value);
    },
    (status, error) => {
      setSaveStatus(status);
      setStatus(status === "Save failed" ? saveFailureMessage(error) : status === "Account changed" ? accountChanged : "", status === "Save failed" || status === "Account changed" ? "error" : "default");
    },
    { base: () => base.current, verify: () => checkAccount(userId) }
  );

  useResetOn([api, attempt, date, draftKey, saver], () => {
    if (!saver) return;
    setError("");
    setUnchecked(false);
    setLoadedDate("");
    setSaveStatus("");
    setConflict(null);
    setOtherDevice(null);
    setUndo(null);
  });
  useEffect(() => {
    forceSnapshot.current = false;
    dateRef.current = date;
    if (!saver) return;
    const controller = new AbortController();
    kept.api<JournalEntry>(`/api/journal/${date}`, { signal: controller.signal }).then((entry) => {
      if (controller.signal.aborted) return;
      base.current = entry.updatedAt ?? "";
      const draft = saver.restore();
      const resume = draft !== null && restoredDraftState(localStorage.getItem(`${draftKey}:base`), entry.updatedAt, entry.content) === "resume";
      setContent(resume ? draft : entry.content);
      setPlace(entry.place ?? null);
      setLoadedDate(date);
      if (date === localDateString()) setTodayWritten(!isBlankEntry(entry.content));
      if (resume) void resumeJournalDraft(forceSnapshot, saver);
      else if (draft !== null) setConflict(draft);
    }).catch((cause: Error) => {
      if (controller.signal.aborted || cause.name === "AbortError") return;
      setError(cause.message || "Unable to load journal entry.");
      setUnchecked(unreachable(cause));
    });
    return () => controller.abort();
  }, [attempt, date, draftKey, kept, saver, setTodayWritten]);

  useEffect(() => claimDay(date), [claimDay, date]);

  useEffect(() => {
    if (home) return;
    const controller = new AbortController();
    loadVersionPreviews(kept.api, date, controller.signal)
      .then((list) => { if (!controller.signal.aborted) setVersionList({ date, list, failed: false }); })
      .catch((cause: Error) => {
        if (!controller.signal.aborted && cause.name !== "AbortError") setVersionList((current) => ({ date, list: current.date === date ? current.list : null, failed: true }));
      });
    return () => controller.abort();
  }, [date, home, kept, versionsRevision]);

  useResetOn([api, date, draftKey, onboardingKey, today], () => { if (!today || date !== today) setShowOnboarding(false); });
  useEffect(() => {
    if (!today || date !== today) return;
    const controller = new AbortController();
    void applyJournalOnboardingStatus(
      kept.api<{ hasEntries: boolean }>("/api/journal/status", { signal: controller.signal }),
      () => !controller.signal.aborted,
      () => !savedKeys.current.has(draftKey) && sessionStorage.getItem(onboardingKey) !== "1",
      setShowOnboarding
    ).catch(() => {}).finally(() => { if (!controller.signal.aborted) setStatusDate(date); });
    return () => controller.abort();
  }, [date, draftKey, kept, onboardingKey, today]);

  useEffect(() => {
    if (!saver) return;
    const warn = (event: BeforeUnloadEvent) => {
      if (saver.hasPending()) { event.preventDefault(); event.returnValue = ""; }
    };
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [saver]);

  const ready = loadedDate === date && !!saver && conflict === null;
  const settled = (loadedDate === date || error !== "") && (!today || date !== today || statusDate === date);
  const earlier = useMemo(() => ({ day: keptDay(kept.peek, date, date === today), versions: kept.peek<JournalVersionPreview[]>(`/api/journal/versions/${date}/previews`) }), [date, kept, today]);
  const old = loadedDate !== date && (!error || unchecked) ? earlier.day : undefined;
  const checking = !!old && !error;
  const text = loadedDate === date ? content : old?.content ?? "";
  const readable = ready || !!old;
  if ((settled || old) && !shown) setShown(true);

  useLayoutEffect(() => {
    if (settled || old) onSettled?.(date);
  }, [date, old, onSettled, settled]);

  useEffect(() => {
    if (!home || !ready || focused.current || homeFocusUsed) return;
    if (earlier.day && document.activeElement?.matches("a, button, input, textarea, select, summary")) return;
    focused.current = true;
    homeFocusUsed = true;
    if (matchMedia("(pointer: fine)").matches && !document.querySelector("dialog[open]")) editor.current?.focus({ preventScroll: true });
  }, [earlier.day, home, ready]);

  const wordCount = readable ? countWords(text) : 0;
  const notStarted = ready && !content.trim() && saveStatus === "";
  const canRestore = saveStatus === "" || saveStatus === "Saved securely";
  const restoreText = async (text: string) => {
    if (!saver) return;
    forceSnapshot.current = true;
    setContent(text);
    saver.input(text);
    await saver.flush();
  };
  const focusEditor = () => requestAnimationFrame(() => editor.current?.focus());
  const openHistory = (at: number | null = null) => {
    setHistory({ at, opener: document.activeElement instanceof HTMLElement ? document.activeElement : null });
  };
  const closeHistory = () => {
    const opener = history?.opener;
    setHistory(null);
    setVersionsRevision((revision) => revision + 1);
    if (opener?.isConnected && !opener.matches(":disabled")) opener.focus();
    else editor.current?.focus();
  };

  const fullDate = longDay(date, today ?? date);
  const when = !today ? "" : isToday ? "Today" : date === shiftDate(today, -1) ? "Yesterday" : "";
  const dateBody = <>
    <span className={styles.numeral} aria-hidden="true">{Number(date.slice(8))}</span>
    <span className="visually-hidden">{when ? `${when}, ${fullDate}` : fullDate}</span>
    <span className={styles.dateMeta} aria-hidden="true">
      <span className={styles.weekdayRow}>
        <span className={styles.weekday}>{weekdayOf(date)}</span>
        {when && <span className={isToday ? styles.todayMark : styles.whenMark}>{when}</span>}
      </span>
      <span className={styles.monthYear}>{monthYear(date)}</span>
    </span>
  </>;
  const saveText = checking ? "Checking for changes…" : old ? "Not checked, may be out of date"
    : !ready && !error && conflict === null ? "Loading journal…"
    : saveStatus === "Saving" ? "Saving…"
    : saveStatus === "Saved securely" ? <>{icons.check}Saved</>
    : saveStatus === "Save failed" ? "Not saved"
    : saveStatus === "Offline" ? "Can't reach Nowment. Kept on this device, will retry"
    : saveStatus === "Account changed" ? accountChanged
    : saveStatus === "Outdated" ? "Reload to continue"
    : notStarted ? <><span className={styles.ring} aria-hidden="true" />Not started</> : "";
  const versions = versionList.date === date ? versionList.list : earlier.versions ?? null;
  const statusId = `${ids}-status`;

  return <>
    <article className={`leaf leaf-perforated ${styles.editor} ${home ? styles.home : styles.page}`} aria-label={home ? "Today’s page" : undefined}>
      <p className={styles.corner}>Week {isoWeek(date)} · Day {dayOfYear(date)} of {daysInYear(Number(date.slice(0, 4)))}</p>
      {home ? <p className={styles.date}>{dateBody}</p> : <PageHeading key={date} className={styles.date}>{dateBody}</PageHeading>}
      {!shown && <div className={styles.pending}><p role="status" className={styles.pendingText}>Loading journal…</p></div>}
      {shown && <>
      {isToday && showOnboarding && !restorePending && <section className={styles.onboarding} aria-labelledby="journal-onboarding-heading">
        <div className={styles.welcome}>
          <h2 id="journal-onboarding-heading">Welcome to Nowment</h2>
          <p>Your journal is private to your account. It saves as you type.</p>
        </div>
        <button type="button" className="primary" onClick={() => { sessionStorage.setItem(onboardingKey, "1"); setShowOnboarding(false); setView("write"); focusEditor(); }}>Start writing</button>
      </section>}
      {today && <section className={styles.question} aria-labelledby={`${ids}-question`}>
        <p className={styles.questionLabel} id={`${ids}-question`}>{isToday ? "Today’s question" : "This day’s question"}</p>
        <div className={styles.questionRow}>
          <p className={styles.questionText} aria-live="polite">{dailyPrompt(date, isToday ? offset : 0)}</p>
          {isToday && <button type="button" className={`plain ${styles.another}`} onClick={nextPrompt}>{leafIcons.refresh}Another question</button>}
        </div>
      </section>}
      {error && <div role="alert" className={styles.alert}><p>{old ? "Can't reach Nowment. The text below was loaded earlier and may be out of date." : error}</p><button type="button" className="secondary" onClick={() => setAttempt((value) => value + 1)}>Retry journal</button></div>}
      {conflict !== null && <div className={styles.conflict}><DraftConflict text={conflict}
        onKeep={() => { removeDraft(localStorage, draftKey); setConflict(null); }}
        onUse={() => {
          setContent(conflict);
          localStorage.setItem(`${draftKey}:base`, base.current);
          setConflict(null);
          forceSnapshot.current = true;
          void saver?.flush();
        }}
        onAppend={content.trim() ? () => {
          const merged = `${content.trimEnd()}\n\n${conflict.trim()}`;
          setContent(merged);
          localStorage.setItem(`${draftKey}:base`, base.current);
          setConflict(null);
          saver?.input(merged);
          void saver?.flush();
        } : undefined} /></div>}
      {!home && <div className={styles.modeRow}>
        <div className={styles.modes}>
          <EditorMode view={view} disabled={!ready} formatting={false} onChange={(next) => { setView(next); if (next === "write") focusEditor(); }} />
        </div>
        <div className={styles.tools}>
          <FormatHelp />
          <button type="button" className={`plain ${styles.tool}`} aria-haspopup="dialog" disabled={!ready} onClick={() => openHistory()}>{leafIcons.history}<span>History</span></button>
        </div>
      </div>}
      <label className="visually-hidden" id="journal-prompt" htmlFor="journal-content">What’s on your mind today?</label>
      <textarea ref={editor} id="journal-content" className={styles.writing} rows={home ? 7 : 8} hidden={view === "read"} aria-describedby={statusId} placeholder={isToday ? "Begin with one honest line." : "Nothing written this day yet."} value={text} disabled={!ready} onChange={(event) => { setContent(event.target.value); setUndo(null); saver?.input(event.target.value); }} />
      {view === "read" && (readable && text.trim() ? <Markdown className={styles.reading} text={text} /> : <p className={styles.readEmpty}>Nothing written this day yet.</p>)}
      <footer className={styles.foot}>
        <p className={styles.status}>
          {readable && !notStarted && !(old && !text.trim()) && <span className={styles.part}>{wordCount} {wordCount === 1 ? "word" : "words"}</span>}
          {wordCount > 0 && <span className={styles.part}>{Math.max(1, Math.round(wordCount / 200))} min read</span>}
          <span className={`${styles.part} ${styles.saved}`} id={statusId} role="status">{saveText}</span>
        </p>
        {saveStatus === "Save failed" && <button type="button" className="secondary" onClick={() => { void saver?.flush(); }}>Retry save</button>}
        {!home && undo?.date === date && <span className={styles.undo}>
          <span role="status">Version restored</span>
          <button type="button" className="plain" disabled={!canRestore} onClick={async () => {
            const text = undo.text;
            setUndo(null);
            await restoreText(text);
            setVersionsRevision((revision) => revision + 1);
            focusEditor();
          }}>Undo</button>
        </span>}
        {home && <Link className={`button-link secondary ${styles.open}`} href={`/journal/${date}`}>{leafIcons.expand}Open full page</Link>}
      </footer>
      {otherDevice?.date === date && <div role="status" className={styles.notice}>
        <p>This day was also edited on another device or tab. The text it replaced is in Version history.</p>
        {otherDevice.text !== false && <button type="button" className="primary" disabled={otherDevice.text === null || !canRestore} onClick={async () => {
          if (typeof otherDevice.text !== "string") return;
          await restoreText(otherDevice.text);
          setOtherDevice(null);
          focusEditor();
        }}>Load the other text</button>}
        <button type="button" className="secondary" onClick={() => openHistory()}>View</button>
        <button type="button" className="plain" onClick={() => setOtherDevice(null)}>Dismiss</button>
      </div>}
      {home && readable && parseTags(text).length > 0 && <p className={styles.tagsIn}><span>Tags in this entry</span><TagList text={text} /></p>}
      {!home && (ready || checking) && <div className={styles.attach} inert={!ready}>
        <PlaceControl key={`${date} ${ready}`} path={`/api/journal/${date}/place`} initial={old ? old.place ?? null : place} subject={fullDate} compact />
        {ready && <MediaStrip owner={{ date }} subject={fullDate} seen={!!earlier.day} compact />}
      </div>}
      </>}
    </article>
    {shown && !home && margin?.({
      tags: readable ? parseTags(text) : [],
      checking,
      history: {
        versions,
        failed: versionList.date === date && versionList.failed,
        ready,
        retry: () => setVersionsRevision((revision) => revision + 1),
        preview: (at) => openHistory(at)
      }
    })}
    {history && <VersionHistoryDialog api={api} date={date} initial={history.at} canRestore={canRestore} onClose={closeHistory} onRestore={async (text) => {
      const before = content;
      await restoreText(text);
      setHistory(null);
      setUndo({ date, text: before });
      setVersionsRevision((revision) => revision + 1);
      focusEditor();
    }} />}
  </>;
}
