"use client";

import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { useDaybook, useLocalToday } from "../../components/app-shell";
import { DraftConflict } from "../../components/draft-conflict";
import { EditorMode, type EditorView } from "../../components/editor-mode";
import { icons } from "../../components/icons";
import { Markdown } from "../../components/markdown";
import { TagList } from "../../components/tag-list";
import { usePromptOffset } from "../../components/use-prompt-offset";
import { useResetOn } from "../../components/use-reset-on";
import { checkAccount } from "../../lib/api";
import { accountChanged, saveFailureMessage } from "../../lib/autosave";
import { dailyPrompt, localDateString } from "../../lib/dates";
import { removeDraft, restoredDraftState } from "../../lib/drafts";
import { parseTags } from "../../lib/tags";
import type { JournalEntry, JournalVersion } from "../../lib/types";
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

// Home focuses today's page once per page load (see the effect in DayEditor).
let homeFocusUsed = false;

// One day's writing: load, draft restore, conflicts, autosave, the other-device note and version history.
// The journal page shows it as a full page; Home shows today's as the left page of the spread.
export function DayEditor({ date, variant = "page", onSaved }: { date: string; variant?: "page" | "home"; onSaved?: () => void }) {
  const { api, userId, setStatus, setTodayWritten } = useDaybook();
  const editor = useRef<HTMLTextAreaElement>(null);
  const savedKeys = useRef(new Set<string>());
  const today = useLocalToday(null);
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
  const focused = useRef(false);
  const isToday = today === date;
  const home = variant === "home";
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
      onSaved?.();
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
    if (!saver) return;
    const warn = (event: BeforeUnloadEvent) => {
      if (saver.hasPending()) { event.preventDefault(); event.returnValue = ""; }
    };
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [saver]);

  const ready = loadedDate === date && !!saver && conflict === null;

  // On Home the cursor waits on today's page once it has loaded; touch screens skip this so no keyboard pops up.
  // Only the first Home of a page load does it: on later client navigation, focus stays on the new page's heading.
  useEffect(() => {
    if (!home || !ready || focused.current || homeFocusUsed) return;
    focused.current = true;
    homeFocusUsed = true;
    if (matchMedia("(pointer: fine)").matches && !document.querySelector("dialog[open]")) editor.current?.focus({ preventScroll: true });
  }, [home, ready]);

  const wordCount = ready ? countWords(content) : 0;
  // Home shows the page's state beside the date, as a planner page would; the footer's status line still announces changes.
  const homeSave = saveStatus === "Saving" ? "Saving…" : saveStatus === "Saved securely" ? "Saved" : saveStatus === "Save failed" ? "Not saved" : ready && !content.trim() ? "Not started" : "";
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

  return <article className={`paper day-editor${home ? " is-home" : ""}`} aria-label={home ? "Today’s page" : undefined}>
    {home && homeSave && <span className="home-save" aria-hidden="true">{homeSave}</span>}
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
      <button type="button" className="ghost" onClick={nextPrompt}>Another question</button>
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
    {!home && <EditorMode view={view} disabled={!ready} onChange={(next) => { setView(next); if (next === "write") requestAnimationFrame(() => editor.current?.focus()); }} />}
    <label className="visually-hidden" id="journal-prompt" htmlFor="journal-content">What’s on your mind today?</label>
    <textarea ref={editor} id="journal-content" rows={home ? 11 : 16} hidden={view === "read"} placeholder={isToday ? "Begin with one honest line." : "Nothing written this day yet."} value={loadedDate === date ? content : ""} disabled={!ready} onChange={(event) => { setContent(event.target.value); saver?.input(event.target.value); }} />
    {view === "read" && (ready && loadedDate === date && content.trim() ? <Markdown className="paper-read" text={content} /> : <p className="note paper-read-empty">Nothing written this day yet.</p>)}
    <footer className="paper-foot">
      <span>{wordCount} {wordCount === 1 ? "word" : "words"}</span>
      {wordCount > 0 && <span>{Math.max(1, Math.round(wordCount / 200))} min read</span>}
      <span className="saved" role="status">{saveStatus === "Saving" ? "Saving…" : saveStatus === "Saved securely" ? <>{icons.check}Saved</> : saveStatus === "Save failed" ? "Not saved" : saveStatus === "Offline" ? "Can't reach Dearo. Kept on this device, will retry" : saveStatus === "Account changed" ? accountChanged : saveStatus === "Outdated" ? "Reload to continue" : ""}</span>
      {saveStatus === "Save failed" && <button type="button" onClick={() => { void saver?.flush(); }}>Retry save</button>}
      {home
        ? <Link className="ghost" href={`/journal/${date}`}>Open full page</Link>
        : <button ref={historyButton} type="button" className="ghost" aria-haspopup="dialog" disabled={!ready} onClick={() => setHistoryOpen(true)}>Version history</button>}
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
    {historyOpen && <VersionHistoryDialog api={api} date={date} canRestore={canRestore} onClose={closeHistory} onRestore={async (text) => {
      await restoreText(text);
      setHistoryOpen(false);
      requestAnimationFrame(() => editor.current?.focus());
    }} />}
  </article>;
}
