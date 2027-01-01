"use client";

import Link from "next/link";
import { useCallback, useEffect, useRef, useState, type KeyboardEvent } from "react";
import { useNowment } from "../../components/app-shell";
import { ConfirmDialog } from "../../components/confirm-dialog";
import { icons } from "../../components/icons";
import { useResetOn } from "../../components/use-reset-on";
import { backupFileError, backupPreview, downloadJson, loadMarkdownDocument, readPlainBackup, sealBackup } from "../../lib/backup";
import { fetchSealedBackup, openBackup, type PlainBackup } from "../../lib/snapshot";
import { downloadBlob, formatBytes, listMedia, mediaArchive } from "../../lib/media";
import { userDraftKeys } from "../../lib/drafts";
import { localDateString } from "../../lib/dates";
import { downloadText, entryYears, toMarkdown } from "../../lib/markdown-export";
import { restoreAndReload } from "../../lib/settings";
import { ImportPane } from "./import-pane";
import { PrintPane } from "./print-pane";
import { ReminderCard } from "./reminder-card";
import { AccountPanes } from "../account/account-page";
import { forgetOpenedThoughts } from "../thoughts/opened-thoughts";
import { Pane, Row, SaveNote, SettingsFrame, frameStyles, type SaveState } from "./settings-frame";
import { dateParts, longDate, monthNames, partsDate, type DateParts } from "./settings-model";
import { useClientValue } from "../../components/use-client-value";
import { readTextSize, showTextSize, textSizes, writeTextSize, type TextSize } from "../../lib/text-size";
import type { AppearanceMode, BackupDocument, Settings } from "../../lib/types";
import styles from "./settings-page.module.css";

const modes: { value: AppearanceMode; label: string; note: string }[] = [
  { value: "light", label: "Light", note: "White pages on a pale desk" },
  { value: "dark", label: "Dark", note: "Softer in a dim room" },
  { value: "system", label: "System", note: "Follows this device" }
];
const restorePrompt = "Choose a backup to see what it holds before anything changes.";
function countText(counts: { dailyEntries: number; thoughtTypes: number; thoughts: number; wishlistItems: number }) {
  return `${counts.dailyEntries} daily entries, ${counts.thoughtTypes} thought types, ${counts.thoughts} thoughts, ${counts.wishlistItems} goals.`;
}

function MiniApp({ tone }: { tone: "light" | "dark" }) {
  return <span className={`${styles.mini} ${tone === "dark" ? styles.miniDark : styles.miniLight}`}>
    <span className={styles.miniSide}><span className={styles.miniMark} /><span className={styles.miniBar} /><span className={styles.miniBar} /><span className={styles.miniBar} /></span>
    <span className={styles.miniLeaf}><span className={styles.miniNum} /><span className={styles.miniLine} /><span className={styles.miniLine} /><span className={`${styles.miniLine} ${styles.miniLineShort}`} /></span>
  </span>;
}

function useSaveState() {
  const run = useRef(0);
  const [state, setState] = useState<SaveState>(null);
  const track = useCallback((work: Promise<boolean>) => {
    const mine = ++run.current;
    setState("saving");
    void work.then((ok) => { if (mine === run.current) setState(ok ? "saved" : null); });
  }, []);
  const clear = useCallback(() => { run.current++; setState(null); }, []);
  return { state, track, clear };
}

function AppearancePane({ mode, disabled, change }: { mode: AppearanceMode | null; disabled: boolean; change(changes: Partial<Settings>): Promise<boolean> }) {
  const save = useSaveState();
  return <Pane id="appearance-heading" title="Appearance" text="Choose the look that feels easiest to write in. Your choice is saved as soon as you pick it.">
    <fieldset className={styles.themes} disabled={disabled} aria-describedby="appearance-saved">
      <legend className="visually-hidden">Appearance</legend>
      {modes.map(({ value, label, note }) => <label key={value} className={styles.theme}>
        <span className={styles.preview} aria-hidden="true">
          <MiniApp tone={value === "dark" ? "dark" : "light"} />
          {value === "system" && <span className={styles.split}><MiniApp tone="dark" /></span>}
        </span>
        <span className={styles.themeChoice}>
          <input type="radio" name="appearance-mode" value={value} className={styles.radio} checked={mode === value} aria-labelledby={`appearance-${value}`} aria-describedby={`appearance-${value}-note`} onChange={() => save.track(change({ appearanceMode: value }))} />
          <span className={styles.themeText}>
            <span id={`appearance-${value}`} className={styles.themeName}>{label}</span>
            <span id={`appearance-${value}-note`} className={styles.themeNote}>{note}</span>
          </span>
        </span>
      </label>)}
    </fieldset>
    <SaveNote id="appearance-saved" state={save.state} />
    <TextSizeRow />
  </Pane>;
}

function TextSizeRow() {
  const stored = useClientValue<TextSize | null>(() => readTextSize(localStorage), null);
  const [choice, setChoice] = useState<TextSize | null>(null);
  const size = choice ?? stored;
  const pick = (value: TextSize) => {
    setChoice(value);
    writeTextSize(localStorage, value);
    showTextSize(document.documentElement, value);
  };
  return <fieldset className={styles.textSize}>
    <legend className={frameStyles.settingLabel}>Text size</legend>
    <p className={frameStyles.settingHelp}>Makes the words bigger on this device only.</p>
    <div className={styles.sizes}>
      {textSizes.map(({ value, label }) => <label key={value} className={styles.size}>
        <input type="radio" name="text-size" value={value} checked={size === value} onChange={() => pick(value)} />
        <span className={styles.sizeSample} data-size={value} aria-hidden="true">Aa</span>
        <span>{label}</span>
      </label>)}
    </div>
  </fieldset>;
}

export function LifePane({ birthDate, ready, disabled, change }: { birthDate: string | null; ready: boolean; disabled: boolean; change(changes: Partial<Settings>): Promise<boolean> }) {
  const save = useSaveState();
  const [parts, setParts] = useState<DateParts>(() => dateParts(ready ? birthDate : null));
  const [error, setError] = useState("");
  const fields = useRef<HTMLFieldSetElement>(null);
  useResetOn([ready, birthDate], () => {
    const result = partsDate(parts, localDateString());
    if (!result || "error" in result || result.value !== birthDate) { setParts(dateParts(ready ? birthDate : null)); setError(""); }
  });

  const update = (part: keyof DateParts, value: string) => { setParts({ ...parts, [part]: value }); setError(""); save.clear(); };
  const commit = (next: DateParts, leaving: boolean) => {
    const result = partsDate(next, localDateString());
    if (!result) return;
    if ("error" in result) { if (leaving) setError(result.error); return; }
    setError("");
    if (result.value !== birthDate) save.track(change({ birthDate: result.value }));
  };
  const leave = () => {
    requestAnimationFrame(() => { if (!fields.current?.contains(document.activeElement)) commit(parts, true); });
  };
  const enter = (event: KeyboardEvent) => { if (event.key === "Enter") { event.preventDefault(); commit(parts, true); } };
  const help = birthDate && ready ? `Life in weeks counts your weeks from ${longDate(birthDate)}.` : "Not set yet. Life in weeks needs it to draw your grid.";

  return <Pane id="life-heading" title="Life in weeks" text="Life in weeks draws your life as a grid, one square for every week.">
    <fieldset ref={fields} className={styles.dateFields} disabled={disabled} onBlur={leave} aria-describedby="birth-date-help birth-date-saved">
      <legend className={styles.dateLegend}>Birth date</legend>
      <p id="birth-date-help" className={frameStyles.settingHelp}>{help} Saved as soon as the date is complete.</p>
      <div className={styles.dateRow}>
        <div className={`field ${styles.dayField}`}>
          <label htmlFor="birth-day">Day</label>
          <input id="birth-day" inputMode="numeric" autoComplete="bday-day" maxLength={2} value={parts.day} aria-invalid={error ? true : undefined} onChange={(event) => update("day", event.currentTarget.value)} onKeyDown={enter} />
        </div>
        <div className={`field ${styles.monthField}`}>
          <label htmlFor="birth-month">Month</label>
          <select id="birth-month" autoComplete="bday-month" value={parts.month} aria-invalid={error ? true : undefined} onChange={(event) => { const next = { ...parts, month: event.currentTarget.value }; setParts(next); setError(""); commit(next, false); }}>
            <option value="">Month</option>
            {monthNames.map((name, index) => <option key={name} value={String(index + 1)}>{name}</option>)}
          </select>
        </div>
        <div className={`field ${styles.yearField}`}>
          <label htmlFor="birth-year">Year</label>
          <input id="birth-year" inputMode="numeric" autoComplete="bday-year" maxLength={4} value={parts.year} aria-invalid={error ? true : undefined} onChange={(event) => update("year", event.currentTarget.value)} onKeyDown={enter} />
        </div>
      </div>
      {error && <p className="field-error" role="alert">{error}</p>}
    </fieldset>
    <SaveNote id="birth-date-saved" state={save.state} />
    <p className={styles.openLife}><Link className="plain" href="/life">Open Life in weeks{icons.right}</Link></p>
  </Pane>;
}

export function SettingsPage() {
  const { api, settings, settingsWriter, settingsLocked, acceptSettings, resumeSettings } = useNowment();
  const latestLoad = useRef<AbortController | null>(null);
  const [settingsReady, setSettingsReady] = useState(false);
  const [loadingError, setLoadingError] = useState("");
  const [restoring, setRestoring] = useState(false);

  const startLoad = useCallback(() => {
    latestLoad.current?.abort();
    const controller = new AbortController();
    latestLoad.current = controller;
    return controller;
  }, []);
  const readSettings = useCallback(async (signal: AbortSignal) => {
    const recovering = settingsWriter.isSuspended();
    const version = recovering ? settingsWriter.beginRecovery() : settingsWriter.version();
    const loadedSettings = await api<Settings>("/api/settings", { signal });
    if (signal.aborted) return false;
    if (recovering) return resumeSettings(loadedSettings, version);
    if (settingsWriter.isSuspended()) return false;
    acceptSettings(loadedSettings, version);
    return true;
  }, [acceptSettings, api, resumeSettings, settingsWriter]);
  const showLoaded = useCallback((ready: boolean) => {
    if (!ready) return;
    setSettingsReady(true);
    setLoadingError("");
  }, []);
  const load = async () => {
    const controller = startLoad();
    try { showLoaded(await readSettings(controller.signal)); }
    catch (cause) { if (!controller.signal.aborted) throw cause; }
  };

  useEffect(() => {
    const controller = startLoad();
    readSettings(controller.signal).then(showLoaded, (error: Error) => {
      if (!controller.signal.aborted && error.name !== "AbortError") setLoadingError(error.message || "Unable to load settings.");
    });
    return () => controller.abort();
  }, [readSettings, showLoaded, startLoad]);

  const change = async (changes: Partial<Settings>) => {
    if (!settingsReady || settingsWriter.isLocked()) return false;
    await settingsWriter.update(changes);
    const current = settingsWriter.current();
    return (Object.keys(changes) as (keyof Settings)[]).every((key) => current[key] === changes[key]);
  };
  const disabled = !settingsReady || settingsLocked || restoring;

  return <SettingsFrame>{(open) => <>
    {loadingError && <div role="alert" className={styles.alert}><p>{loadingError}</p><button className="secondary" type="button" onClick={() => { void load().catch((error: Error) => setLoadingError(error.message)); }}>Retry settings</button></div>}
    {!settingsReady && !loadingError && <p className={frameStyles.saveNote} role="status">Loading settings…</p>}
    {open === "appearance" && <AppearancePane mode={settingsReady ? settings.appearanceMode : null} disabled={!settingsReady || settingsLocked || restoring} change={change} />}
    {open === "life" && <LifePane birthDate={settings.birthDate ?? null} ready={settingsReady} disabled={disabled} change={change} />}
    {open === "reminder" && <ReminderCard restoring={restoring} />}
    {open === "backup" && <BackupPane settingsReady={settingsReady} setSettingsReady={setSettingsReady} restoring={restoring} setRestoring={setRestoring} load={load} setLoadingError={setLoadingError} />}
    {open === "import" && <ImportPane restoring={restoring} />}
    {open === "markdown" && <MarkdownPane />}
    {open === "print" && <PrintPane />}
    <AccountPanes open={open} />
  </>}</SettingsFrame>;
}

function BackupPane({ settingsReady, setSettingsReady, restoring, setRestoring, load, setLoadingError }: {
  settingsReady: boolean;
  setSettingsReady(value: boolean): void;
  restoring: boolean;
  setRestoring(value: boolean): void;
  load(): Promise<void>;
  setLoadingError(message: string): void;
}) {
  const { api, plainApi, vault, userId, today, settingsWriter, settingsLocked, lockSettings, unlockSettings, suspendSettings, setStatus } = useNowment();
  const fileRead = useRef(0);
  const restoreFile = useRef<HTMLInputElement>(null);
  const [selectedBackup, setSelectedBackup] = useState<PlainBackup | null>(null);
  const [downloading, setDownloading] = useState(false);
  const [downloadError, setDownloadError] = useState("");

  const download = async () => {
    setDownloading(true);
    setDownloadError("");
    try {
      const { doc } = await fetchSealedBackup(vault.userId);
      downloadJson(`nowment-${today}.json`, await openBackup(vault, doc));
    } catch (cause) {
      setDownloadError(cause instanceof Error && cause.message ? cause.message : "Nowment could not prepare the backup. Try again.");
    } finally { setDownloading(false); }
  };
  const [preview, setPreview] = useState(restorePrompt);
  const [confirmRestore, setConfirmRestore] = useState(false);

  const selectFile = async (file?: File) => {
    const version = ++fileRead.current;
    setSelectedBackup(null);
    if (!file) { setPreview(restorePrompt); return; }
    try {
      const backup: unknown = JSON.parse(await file.text());
      const counts = backupPreview(backup);
      const plain = readPlainBackup(backup);
      if (version !== fileRead.current) return;
      setSelectedBackup(plain);
      setPreview(`This file holds ${countText(counts)}`);
    } catch (cause) {
      if (version === fileRead.current) setPreview(backupFileError(cause));
    }
  };

  return <Pane id="backup-heading" title="Backup and restore" text="Keep a copy of everything you have written, and bring it back if you ever need to.">
    <Row label="Download a backup" help="One file with every entry, thought, goal and setting, unlocked on this device so you can read it anywhere. Keep it somewhere safe. Version history is not included.">
      <div className={frameStyles.actions}>
        <button className="primary" type="button" disabled={downloading} onClick={() => { void download(); }}>{downloading ? "Preparing the backup…" : "Download a backup"}</button>
        {downloadError && <p role="alert" className={frameStyles.error}>{downloadError}</p>}
      </div>
    </Row>
    <MediaDownloadRow />
    <Row label="Restore a backup" help="Replaces what is in your account with the file. You see what it holds before anything changes." wide>
      <form className={styles.restore} onSubmit={(event) => { event.preventDefault(); if (selectedBackup && !settingsWriter.isLocked()) setConfirmRestore(true); }}>
        <div className="field">
          <label htmlFor="restore-backup">Restore backup file</label>
          <input ref={restoreFile} id="restore-backup" type="file" accept=".json,application/json" aria-describedby="restore-preview" disabled={settingsLocked || restoring} onChange={(event) => { void selectFile(event.currentTarget.files?.[0]); }} />
          <p id="restore-preview" className="field-hint" aria-live="polite">{preview}</p>
        </div>
        <div className={frameStyles.actions}>
          <button className="secondary" type="submit" disabled={!selectedBackup || !settingsReady || restoring || settingsLocked}>Restore backup</button>
        </div>
      </form>
    </Row>

    {confirmRestore && <ConfirmDialog title="Replace everything with this backup?" description="Everything in Nowment now is replaced by the backup. Version history is cleared, because backups do not hold it. Unsaved writing on this device is deleted. Photos and audio on days stay. Photos and audio on thoughts are deleted." confirmLabel="Restore backup" tone="neutral" onClose={() => setConfirmRestore(false)} onConfirm={async () => {
      lockSettings();
      setRestoring(true);
      try {
        await settingsWriter.idle();
        await restoreAndReload(
          async () => plainApi("/api/restore", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(await sealBackup(vault, selectedBackup!)) }),
          (counts) => {
            try { for (const key of userDraftKeys(localStorage, userId)) localStorage.removeItem(key); } catch {}
            forgetOpenedThoughts(api);
            suspendSettings();
            setSettingsReady(false);
            setSelectedBackup(null);
            if (restoreFile.current) restoreFile.current.value = "";
            setPreview(restorePrompt);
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
  </Pane>;
}

function MediaDownloadRow() {
  const { plainApi, vault, today } = useNowment();
  const [usage, setUsage] = useState<{ used: number; cap: number } | null>(null);
  const [progress, setProgress] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    const controller = new AbortController();
    listMedia(plainApi, null, controller.signal).then((list) => setUsage({ used: list.used, cap: list.cap })).catch(() => {});
    return () => controller.abort();
  }, [plainApi]);

  const download = async () => {
    setBusy(true);
    setError("");
    try {
      const { blob, count, skipped } = await mediaArchive(plainApi, vault, (done, total) => setProgress(total ? `Unlocking ${done} of ${total}…` : ""));
      if (count === 0 && skipped === 0) { setProgress("There are no photos or audio to download."); return; }
      downloadBlob(`nowment-photos-and-audio-${today}.zip`, blob);
      setProgress(skipped ? `Downloaded ${count}. ${skipped} could not be opened and were left out.` : `Downloaded ${count}.`);
    } catch (cause) {
      setProgress("");
      setError(cause instanceof Error && cause.message ? cause.message : "Nowment could not prepare the download. Try again.");
    } finally { setBusy(false); }
  };

  return <Row label="Download photos and audio" help={`A zip of every photo and recording, unlocked on this device and named by date. It cannot be restored, and the backup file above does not include them.${usage ? ` Using ${formatBytes(usage.used)} of ${formatBytes(usage.cap)}.` : ""}`}>
    <div className={frameStyles.actions}>
      <button className="secondary" type="button" disabled={busy} onClick={() => { void download(); }}>{busy ? "Preparing the download…" : "Download photos and audio"}</button>
      {progress && <p role="status" className={frameStyles.settingHelp}>{progress}</p>}
      {error && <p role="alert" className={frameStyles.error}>{error}</p>}
    </div>
  </Row>;
}

function MarkdownPane() {
  const { api } = useNowment();
  const [markdownDoc, setMarkdownDoc] = useState<BackupDocument | null>(null);
  const [markdownState, setMarkdownState] = useState<"idle" | "loading" | "error">("idle");
  const [markdownError, setMarkdownError] = useState("");
  const [markdownYear, setMarkdownYear] = useState("");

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

  return <Pane id="markdown-heading" title="Download as text" text="Your journal as a Markdown text file you can open and read anywhere. It cannot be restored, so keep a backup too.">
    {!markdownDoc && <Row label="Your entries" help="Nowment gathers your journal first, then you choose a year.">
      {markdownState === "idle" && <button className="secondary" type="button" onClick={() => { void loadMarkdown(); }}>Load entries</button>}
      {markdownState === "loading" && <p className={frameStyles.saveNote} role="status">Loading entries…</p>}
      {markdownState === "error" && <div role="alert" className={frameStyles.actions}><p className={frameStyles.error}>{markdownError}</p><button className="secondary" type="button" onClick={() => { void loadMarkdown(); }}>Retry</button></div>}
    </Row>}
    {markdownDoc && years.length === 0 && <Row label="Nothing to export yet" help="No journal entries to export yet." />}
    {markdownDoc && years.length > 0 && <Row label="Year" htmlFor="markdown-year" help="All entries in one file, or one year at a time.">
      <select id="markdown-year" className={styles.select} value={markdownYear} onChange={(event) => setMarkdownYear(event.currentTarget.value)}>
        <option value="">All entries</option>
        {years.map((year) => <option key={year} value={year}>{year}</option>)}
      </select>
      <button className="primary" type="button" onClick={() => { const year = markdownYear || null; downloadText(`nowment-journal-${year ?? "all"}.md`, toMarkdown(markdownDoc, year)); }}>Download as text</button>
    </Row>}
  </Pane>;
}
