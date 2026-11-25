"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { useDaybook } from "../../components/app-shell";
import { ConfirmDialog } from "../../components/confirm-dialog";
import { icons } from "../../components/icons";
import { PageHead } from "../../components/page-head";
import { backupPreview, loadMarkdownDocument } from "../../lib/backup";
import { userDraftKeys } from "../../lib/drafts";
import { localDateString } from "../../lib/dates";
import { downloadText, entryYears, toMarkdown } from "../../lib/markdown-export";
import { restoreAndReload } from "../../lib/settings";
import { ReminderCard } from "./reminder-card";
import type { AppearanceMode, BackupDocument, Settings } from "../../lib/types";

const modes: { value: AppearanceMode; label: string }[] = [
  { value: "light", label: "Light" }, { value: "dark", label: "Dark" }, { value: "system", label: "System" }
];
function countText(counts: { dailyEntries: number; thoughtTypes: number; thoughts: number; wishlistItems: number }) {
  return `${counts.dailyEntries} daily entries, ${counts.thoughtTypes} thought types, ${counts.thoughts} thoughts, ${counts.wishlistItems} wishlist items.`;
}

export function SettingsPage() {
  const { api, userId, settings, settingsWriter, settingsLocked, acceptSettings, lockSettings, unlockSettings, suspendSettings, resumeSettings, setStatus } = useDaybook();
  const fileRead = useRef(0);
  const restoreFile = useRef<HTMLInputElement>(null);
  const loadVersion = useRef(0);
  const [settingsReady, setSettingsReady] = useState(false);
  const [loadingError, setLoadingError] = useState("");
  const [selectedBackup, setSelectedBackup] = useState<unknown>(null);
  const [preview, setPreview] = useState("Choose a backup to preview its record counts.");
  const [restoring, setRestoring] = useState(false);
  const [confirmRestore, setConfirmRestore] = useState(false);
  const [markdownDoc, setMarkdownDoc] = useState<BackupDocument | null>(null);
  const [markdownState, setMarkdownState] = useState<"idle" | "loading" | "error">("idle");
  const [markdownError, setMarkdownError] = useState("");
  const [markdownYear, setMarkdownYear] = useState("");

  const load = useCallback(async (signal?: AbortSignal) => {
    const revision = ++loadVersion.current;
    const recovering = settingsWriter.isSuspended();
    const version = recovering ? settingsWriter.beginRecovery() : settingsWriter.version();
    let loadedSettings: Settings;
    try {
      loadedSettings = await api<Settings>("/api/settings", { signal });
    } catch (cause) {
      if (signal?.aborted || revision !== loadVersion.current) return;
      throw cause;
    }
    if (signal?.aborted || revision !== loadVersion.current) return;
    if (recovering) {
      if (!resumeSettings(loadedSettings, version)) return;
    } else {
      if (settingsWriter.isSuspended()) return;
      acceptSettings(loadedSettings, version);
    }
    setSettingsReady(true);
    setLoadingError("");
  }, [acceptSettings, api, resumeSettings, settingsWriter]);

  useEffect(() => {
    const controller = new AbortController();
    // eslint-disable-next-line react-hooks/set-state-in-effect -- load() sets state only after its request settles; the rule cannot see past the await
    void load(controller.signal).catch((error: Error) => {
      if (!controller.signal.aborted && error.name !== "AbortError") setLoadingError(error.message || "Unable to load settings.");
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps -- counters, not DOM nodes: cleanup wants their latest values
    return () => { controller.abort(); loadVersion.current++; fileRead.current++; };
  }, [load]);

  const change = (changes: Partial<Settings>) => {
    if (settingsReady && !settingsWriter.isLocked()) void settingsWriter.update(changes);
  };

  const selectFile = async (file?: File) => {
    const version = ++fileRead.current;
    setSelectedBackup(null);
    if (!file) { setPreview("Choose a backup to preview its record counts."); return; }
    try {
      const backup: unknown = JSON.parse(await file.text());
      const counts = backupPreview(backup);
      if (version !== fileRead.current) return;
      setSelectedBackup(backup);
      setPreview(countText(counts));
    } catch (cause) {
      if (version === fileRead.current) setPreview(cause instanceof Error ? cause.message : "Backup file is not valid JSON.");
    }
  };

  const loadMarkdown = async () => {
    setMarkdownState("loading");
    const result = await loadMarkdownDocument(api);
    if ("doc" in result) {
      setMarkdownDoc(result.doc);
      setMarkdownYear("");
      setMarkdownState("idle");
    } else {
      setMarkdownError(result.error);
      setMarkdownState("error");
    }
  };
  const years = markdownDoc ? entryYears(markdownDoc) : [];

  return <>
    <PageHead icon={icons.settings} title="Settings" sub="Set up your writing space and keep it safely backed up." />
    {loadingError && <div role="alert"><p>{loadingError}</p><button type="button" onClick={() => { void load().catch((error: Error) => setLoadingError(error.message)); }}>Retry settings</button></div>}
    {!settingsReady && !loadingError && <p role="status">Loading settings…</p>}

    <section className="settings-card" aria-labelledby="appearance-heading">
      <h2 id="appearance-heading">Appearance</h2>
      <p>Choose the look that feels easiest to write in.</p>
      <fieldset className="settings-control-group" disabled={!settingsReady || settingsLocked || restoring}>
        <legend>Appearance</legend>
        <div className="settings-options">{modes.map(({ value, label }) => <label className="settings-option" key={value}><input type="radio" name="appearance-mode" value={value} checked={settingsReady && settings.appearanceMode === value} onChange={() => change({ appearanceMode: value })} /><span>{label}</span></label>)}</div>
      </fieldset>
    </section>

    <section className="settings-card" aria-labelledby="life-heading">
      <h2 id="life-heading">Life in weeks</h2>
      <p>Your dashboard fills one dot for every seven days since you were born.</p>
      <form className="type-form" onSubmit={(event) => { event.preventDefault(); const value = new FormData(event.currentTarget).get("birth-date"); if (typeof value === "string" && value) change({ birthDate: value }); }}>
        <label htmlFor="birth-date">Birth date<input id="birth-date" name="birth-date" type="date" max={localDateString()} key={settingsReady ? settings.birthDate ?? "" : ""} defaultValue={settingsReady ? settings.birthDate ?? "" : ""} required disabled={!settingsReady || settingsLocked || restoring} /></label>
        <button className="primary" type="submit" disabled={!settingsReady || settingsLocked || restoring}>Save birth date</button>
      </form>
    </section>

    <ReminderCard restoring={restoring} />

    <section className="settings-card" aria-labelledby="backup-heading">
      <h2 id="backup-heading">Backup and restore</h2>
      <a className="button-link" href="/api/backup">Export backup</a>
      <form className="backup-controls" onSubmit={(event) => { event.preventDefault(); if (selectedBackup && !settingsWriter.isLocked()) setConfirmRestore(true); }}>
        <label htmlFor="restore-backup">Restore backup file</label>
        <input ref={restoreFile} id="restore-backup" type="file" accept=".json,application/json" disabled={settingsLocked || restoring} onChange={(event) => { void selectFile(event.currentTarget.files?.[0]); }} />
        <p aria-live="polite">{preview}</p>
        <button className="danger" type="submit" disabled={!selectedBackup || !settingsReady || restoring || settingsLocked}>Restore backup</button>
      </form>
    </section>

    <section className="settings-card" aria-labelledby="markdown-heading">
      <h2 id="markdown-heading">Export as Markdown</h2>
      <p>Markdown files are readable plain text, like the JSON backup, and cannot be restored. Use Export backup to keep a restorable copy.</p>
      {!markdownDoc && markdownState !== "loading" && markdownState !== "error" && <button type="button" onClick={() => { void loadMarkdown(); }}>Load entries</button>}
      {markdownState === "loading" && <p role="status">Loading entries…</p>}
      {markdownState === "error" && <div role="alert"><p>{markdownError}</p><button type="button" onClick={() => { void loadMarkdown(); }}>Retry</button></div>}
      {markdownDoc && years.length === 0 && <p>No journal entries to export yet.</p>}
      {markdownDoc && years.length > 0 && <div className="backup-controls">
        <label htmlFor="markdown-year">Year</label>
        <select id="markdown-year" value={markdownYear} onChange={(event) => setMarkdownYear(event.currentTarget.value)}>
          <option value="">All entries</option>
          {years.map((year) => <option key={year} value={year}>{year}</option>)}
        </select>
        <button className="primary" type="button" onClick={() => { const year = markdownYear || null; downloadText(`dearo-journal-${year ?? "all"}.md`, toMarkdown(markdownDoc, year)); }}>Download Markdown</button>
      </div>}
    </section>

    {confirmRestore && <ConfirmDialog title="Please confirm" description="Restore this backup? Current data will be replaced, version history is cleared and is not in backups, and unsaved writing on this device will be deleted." confirmLabel="Restore backup" onClose={() => setConfirmRestore(false)} onConfirm={async () => {
      lockSettings();
      setRestoring(true);
      try {
        await settingsWriter.idle();
        await restoreAndReload(
          () => api("/api/restore", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(selectedBackup) }),
          (counts) => {
            try { for (const key of userDraftKeys(localStorage, userId)) localStorage.removeItem(key); } catch {}
            suspendSettings();
            setSettingsReady(false);
            setSelectedBackup(null);
            if (restoreFile.current) restoreFile.current.value = "";
            setPreview("Choose a backup to preview its record counts.");
            setStatus(`Restored ${countText(counts)}`, "success");
          },
          () => load(),
          (error) => setLoadingError(error.message)
        );
      } catch (cause) {
        unlockSettings();
        throw cause;
      } finally { setRestoring(false); }
    }} />}
  </>;
}
