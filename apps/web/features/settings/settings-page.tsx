"use client";

import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from "react";
import { useDaybook, type DaybookContext } from "../../components/app-shell";
import { ConfirmDialog } from "../../components/confirm-dialog";
import { PageHeading } from "../../components/page-heading";
import { backupPreview } from "../../lib/backup";
import { localDateString } from "../../lib/dates";
import { createTypeRenamer, restoreAndReload } from "../../lib/settings";
import type { AccentColor, AppearanceMode, Settings, ThoughtType } from "../../lib/types";

const modes: { value: AppearanceMode; label: string }[] = [
  { value: "light", label: "Light" }, { value: "dark", label: "Dark" }, { value: "system", label: "System" }
];
const accents: { value: AccentColor; label: string }[] = [
  { value: "green", label: "Green" }, { value: "blue", label: "Blue" }, { value: "plum", label: "Plum" },
  { value: "terracotta", label: "Terracotta" }, { value: "gold", label: "Gold" }
];
function countText(counts: { dailyEntries: number; thoughtTypes: number; thoughts: number; wishlistItems: number }) {
  return `${counts.dailyEntries} daily entries, ${counts.thoughtTypes} thought types, ${counts.thoughts} thoughts, ${counts.wishlistItems} wishlist items.`;
}

function ThoughtTypeRow({ type, api, setStatus, onSaved, onDelete, track, disabled }: {
  type: ThoughtType;
  api: DaybookContext["api"];
  setStatus: DaybookContext["setStatus"];
  onSaved(type: ThoughtType): void;
  onDelete(type: ThoughtType): void;
  track<T>(request: Promise<T>): Promise<T>;
  disabled: boolean;
}) {
  const input = useRef<HTMLInputElement>(null);
  const [name, setName] = useState(type.name);
  const [saving, setSaving] = useState(false);
  const renamer = useMemo(() => createTypeRenamer((next) => api<ThoughtType>(`/api/thought-types/${type.id}`, {
    method: "PUT", headers: { "content-type": "application/json" }, body: JSON.stringify({ name: next })
  })), [api, type.id]);

  const rename = async () => {
    if (disabled || renamer.pending()) return;
    setSaving(true);
    await track((async () => {
      try {
        const saved = await renamer.rename(name);
        if (!saved) return;
        setName(saved.name);
        onSaved(saved);
        setStatus("Thought type renamed.", "success");
      } catch (cause) {
        setStatus(cause instanceof Error ? cause.message : "Unable to rename thought type.", "error");
        requestAnimationFrame(() => input.current?.focus());
      } finally { setSaving(false); }
    })());
  };

  return <li>
    <input ref={input} aria-label={`Thought type ${type.name}`} maxLength={50} value={name} disabled={saving || disabled} onChange={(event) => { if (!renamer.pending() && !disabled) setName(event.target.value); }} />
    <button type="button" disabled={saving || disabled} onClick={() => { void rename(); }}>Rename</button>
    <button className="danger" type="button" disabled={saving || disabled} onClick={() => onDelete(type)}>Delete</button>
  </li>;
}

export function SettingsPage() {
  const { api, settings, settingsWriter, settingsLocked, acceptSettings, lockSettings, unlockSettings, suspendSettings, resumeSettings, setStatus } = useDaybook();
  const fileRead = useRef(0);
  const restoreFile = useRef<HTMLInputElement>(null);
  const loadVersion = useRef(0);
  const addInput = useRef<HTMLInputElement>(null);
  const typeWrites = useRef(new Set<Promise<unknown>>());
  const [settingsReady, setSettingsReady] = useState(false);
  const [types, setTypes] = useState<ThoughtType[] | null>(null);
  const [newName, setNewName] = useState("");
  const [loadingError, setLoadingError] = useState("");
  const [selectedBackup, setSelectedBackup] = useState<unknown>(null);
  const [preview, setPreview] = useState("Choose a backup to preview its record counts.");
  const [restoring, setRestoring] = useState(false);
  const [deleting, setDeleting] = useState<ThoughtType | null>(null);
  const [confirmRestore, setConfirmRestore] = useState(false);

  const trackType = useCallback(<T,>(request: Promise<T>): Promise<T> => {
    typeWrites.current.add(request);
    void request.finally(() => typeWrites.current.delete(request)).catch(() => {});
    return request;
  }, []);

  const load = useCallback(async (signal?: AbortSignal) => {
    const revision = ++loadVersion.current;
    const recovering = settingsWriter.isSuspended();
    const version = recovering ? settingsWriter.beginRecovery() : settingsWriter.version();
    let loadedSettings: Settings;
    let loadedTypes: ThoughtType[];
    try {
      [loadedSettings, loadedTypes] = await Promise.all([
        api<Settings>("/api/settings", { signal }), api<ThoughtType[]>("/api/thought-types", { signal })
      ]);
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
    setTypes(loadedTypes);
    setLoadingError("");
  }, [acceptSettings, api, resumeSettings, settingsWriter]);

  useEffect(() => {
    const controller = new AbortController();
    void load(controller.signal).catch((error: Error) => {
      if (!controller.signal.aborted && error.name !== "AbortError") setLoadingError(error.message || "Unable to load settings.");
    });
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

  const addType = async (event: FormEvent) => {
    event.preventDefault();
    if (!types || settingsWriter.isLocked() || restoring) return;
    try {
      const created = await api<ThoughtType>("/api/thought-types", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ name: newName }) });
      setTypes((current) => [...(current ?? []), created]);
      setNewName("");
      setStatus("Thought type added.", "success");
    } catch (cause) {
      setStatus(cause instanceof Error ? cause.message : "Unable to add thought type.", "error");
      addInput.current?.focus();
    }
  };

  return <>
    <PageHeading>Settings</PageHeading>
    <p className="page-intro">Set up your writing space and keep it safely backed up.</p>
    {loadingError && <div role="alert"><p>{loadingError}</p><button type="button" onClick={() => { void load().catch((error: Error) => setLoadingError(error.message)); }}>Retry settings</button></div>}
    {!settingsReady && !loadingError && <p role="status">Loading settings…</p>}

    <section className="settings-card" aria-labelledby="appearance-heading">
      <h2 id="appearance-heading">Appearance</h2>
      <p>Choose the look that feels easiest to write in.</p>
      <fieldset className="settings-control-group" disabled={!settingsReady || settingsLocked || restoring}>
        <legend>Appearance</legend>
        <div className="settings-options">{modes.map(({ value, label }) => <label className="settings-option" key={value}><input type="radio" name="appearance-mode" value={value} checked={settingsReady && settings.appearanceMode === value} onChange={() => change({ appearanceMode: value })} /><span>{label}</span></label>)}</div>
      </fieldset>
      <fieldset className="settings-control-group" disabled={!settingsReady || settingsLocked || restoring}>
        <legend>Accent color</legend>
        <div className="accent-options">{accents.map(({ value, label }) => <label className="accent-swatch" data-accent-swatch={value} key={value}><input type="radio" name="accent-color" value={value} checked={settingsReady && settings.accentColor === value} onChange={() => change({ accentColor: value })} /><span>{label}</span></label>)}</div>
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

    <section className="settings-card" aria-labelledby="backup-heading">
      <h2 id="backup-heading">Backup and restore</h2>
      <a className="button-link" href="/api/backup">Export backup</a>
      <form className="backup-controls" onSubmit={(event) => { event.preventDefault(); if (selectedBackup && !settingsWriter.isLocked()) setConfirmRestore(true); }}>
        <label htmlFor="restore-backup">Restore backup file</label>
        <input ref={restoreFile} id="restore-backup" type="file" accept=".json,application/json" disabled={settingsLocked || restoring} onChange={(event) => { void selectFile(event.currentTarget.files?.[0]); }} />
        <p aria-live="polite">{preview}</p>
        <button className="danger" type="submit" disabled={!selectedBackup || !settingsReady || !types || restoring || settingsLocked}>Restore backup</button>
      </form>
    </section>

    <section className="settings-card" aria-labelledby="types-heading">
      <h2 id="types-heading">Thought types</h2>
      <form className="type-form" onSubmit={(event) => { void trackType(addType(event)); }}>
        <label htmlFor="new-thought-type">New thought type<input ref={addInput} id="new-thought-type" maxLength={50} value={newName} disabled={!types || settingsLocked || restoring} onChange={(event) => setNewName(event.target.value)} /></label>
        <button className="primary" type="submit" disabled={!types || settingsLocked || restoring}>Add type</button>
      </form>
      <p>Deleting a type does not delete writing; it becomes Uncategorized.</p>
      {!types && !loadingError && <p role="status">Loading thought types…</p>}
      {types && <ul className="type-list">{types.map((type) => <ThoughtTypeRow key={type.id} type={type} api={api} setStatus={setStatus} track={trackType} disabled={settingsLocked || restoring} onSaved={(saved) => setTypes((current) => current?.map((item) => item.id === saved.id ? saved : item) ?? [])} onDelete={setDeleting} />)}</ul>}
    </section>

    {confirmRestore && <ConfirmDialog title="Please confirm" description="Restore this backup? Current data will be replaced." confirmLabel="Restore backup" onClose={() => setConfirmRestore(false)} onConfirm={async () => {
      lockSettings();
      setRestoring(true);
      try {
        await settingsWriter.idle();
        await Promise.allSettled([...typeWrites.current]);
        await restoreAndReload(
          () => api("/api/restore", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(selectedBackup) }),
          (counts) => {
            suspendSettings();
            setSettingsReady(false);
            setTypes(null);
            setNewName("");
            setDeleting(null);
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
    {deleting && <ConfirmDialog title="Please confirm" description={`Delete ${deleting.name}? Its writing will become Uncategorized.`} confirmLabel="Delete type" onClose={() => setDeleting(null)} onConfirm={() => trackType((async () => {
      if (settingsWriter.isLocked()) return;
      await api<null>(`/api/thought-types/${deleting.id}`, { method: "DELETE" });
      setTypes((current) => current?.filter((type) => type.id !== deleting.id) ?? []);
      setStatus("Thought type deleted.", "success");
      requestAnimationFrame(() => addInput.current?.focus());
    })())} />}
  </>;
}
