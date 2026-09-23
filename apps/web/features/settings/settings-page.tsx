"use client";

import { useCallback, useEffect, useRef, useState, type FormEvent } from "react";
import { useDaybook } from "../../components/app-shell";
import { ConfirmDialog } from "../../components/confirm-dialog";
import { PageHeading } from "../../components/page-heading";
import { backupPreview } from "../../lib/backup";
import { localDateString } from "../../lib/dates";
import { createSettingsSaver } from "../../lib/settings";
import type { AccentColor, AppearanceMode, RestoreCounts, Settings, ThoughtType } from "../../lib/types";

const modes: { value: AppearanceMode; label: string }[] = [
  { value: "light", label: "Light" }, { value: "dark", label: "Dark" }, { value: "system", label: "System" }
];
const accents: { value: AccentColor; label: string }[] = [
  { value: "green", label: "Green" }, { value: "blue", label: "Blue" }, { value: "plum", label: "Plum" },
  { value: "terracotta", label: "Terracotta" }, { value: "gold", label: "Gold" }
];
type Saver = ReturnType<typeof createSettingsSaver>;

function countText(counts: RestoreCounts) {
  return `${counts.dailyEntries} daily entries, ${counts.thoughtTypes} thought types, ${counts.thoughts} thoughts, ${counts.wishlistItems} wishlist items.`;
}

export function SettingsPage() {
  const { api, applySettings, setStatus } = useDaybook();
  const saver = useRef<Saver | null>(null);
  const lastSettingsSave = useRef<Promise<void>>(Promise.resolve());
  const fileRead = useRef(0);
  const addInput = useRef<HTMLInputElement>(null);
  const typeInputs = useRef<Record<number, HTMLInputElement | null>>({});
  const [settings, setSettings] = useState<Settings | null>(null);
  const [types, setTypes] = useState<ThoughtType[] | null>(null);
  const [names, setNames] = useState<Record<number, string>>({});
  const [newName, setNewName] = useState("");
  const [loadingError, setLoadingError] = useState("");
  const [selectedBackup, setSelectedBackup] = useState<unknown>(null);
  const [preview, setPreview] = useState("Choose a backup to preview its record counts.");
  const [restoring, setRestoring] = useState(false);
  const [deleting, setDeleting] = useState<ThoughtType | null>(null);
  const [confirmRestore, setConfirmRestore] = useState(false);

  const load = useCallback(async (signal?: AbortSignal) => {
    const [loadedSettings, loadedTypes] = await Promise.all([
      api<Settings>("/api/settings", { signal }), api<ThoughtType[]>("/api/thought-types", { signal })
    ]);
    if (signal?.aborted) return;
    saver.current = createSettingsSaver({
      initial: loadedSettings,
      save: (next) => api<Settings>("/api/settings", { method: "PUT", headers: { "content-type": "application/json" }, body: JSON.stringify(next) }),
      apply: (next) => { setSettings(next); applySettings(next); },
      onError: (error) => setStatus(error.message, "error")
    });
    setSettings(loadedSettings);
    applySettings(loadedSettings);
    setTypes(loadedTypes);
    setNames(Object.fromEntries(loadedTypes.map((type) => [type.id, type.name])));
    setLoadingError("");
  }, [api, applySettings, setStatus]);

  useEffect(() => {
    const controller = new AbortController();
    void load(controller.signal).catch((error: Error) => {
      if (!controller.signal.aborted && error.name !== "AbortError") setLoadingError(error.message || "Unable to load settings.");
    });
    return () => { controller.abort(); saver.current = null; fileRead.current++; };
  }, [load]);

  const change = (changes: Partial<Settings>) => {
    if (saver.current) lastSettingsSave.current = saver.current.update(changes);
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
    try {
      const created = await api<ThoughtType>("/api/thought-types", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ name: newName }) });
      setTypes((current) => [...(current ?? []), created]);
      setNames((current) => ({ ...current, [created.id]: created.name }));
      setNewName("");
      setStatus("Thought type added.", "success");
    } catch (cause) {
      setStatus(cause instanceof Error ? cause.message : "Unable to add thought type.", "error");
      addInput.current?.focus();
    }
  };

  const renameType = async (type: ThoughtType) => {
    try {
      const saved = await api<ThoughtType>(`/api/thought-types/${type.id}`, { method: "PUT", headers: { "content-type": "application/json" }, body: JSON.stringify({ name: names[type.id] }) });
      setTypes((current) => current?.map((item) => item.id === saved.id ? saved : item) ?? []);
      setNames((current) => ({ ...current, [saved.id]: saved.name }));
      setStatus("Thought type renamed.", "success");
    } catch (cause) {
      setStatus(cause instanceof Error ? cause.message : "Unable to rename thought type.", "error");
      typeInputs.current[type.id]?.focus();
    }
  };

  return <>
    <PageHeading>Settings</PageHeading>
    <p className="page-intro">Set up your writing space and keep it safely backed up.</p>
    {loadingError && <div role="alert"><p>{loadingError}</p><button type="button" onClick={() => { void load().catch((error: Error) => setLoadingError(error.message)); }}>Retry settings</button></div>}
    {!settings && !loadingError && <p role="status">Loading settings…</p>}

    <section className="settings-card" aria-labelledby="appearance-heading">
      <h2 id="appearance-heading">Appearance</h2>
      <p>Choose the look that feels easiest to write in.</p>
      <fieldset className="settings-control-group" disabled={!settings || restoring}>
        <legend>Appearance</legend>
        <div className="settings-options">{modes.map(({ value, label }) => <label className="settings-option" key={value}><input type="radio" name="appearance-mode" value={value} checked={settings?.appearanceMode === value} onChange={() => change({ appearanceMode: value })} /><span>{label}</span></label>)}</div>
      </fieldset>
      <fieldset className="settings-control-group" disabled={!settings || restoring}>
        <legend>Accent color</legend>
        <div className="accent-options">{accents.map(({ value, label }) => <label className="accent-swatch" data-accent-swatch={value} key={value}><input type="radio" name="accent-color" value={value} checked={settings?.accentColor === value} onChange={() => change({ accentColor: value })} /><span>{label}</span></label>)}</div>
      </fieldset>
    </section>

    <section className="settings-card" aria-labelledby="life-heading">
      <h2 id="life-heading">Life in weeks</h2>
      <p>Your dashboard fills one dot for every seven days since you were born.</p>
      <form className="type-form" onSubmit={(event) => { event.preventDefault(); const value = new FormData(event.currentTarget).get("birth-date"); if (typeof value === "string" && value) change({ birthDate: value }); }}>
        <label htmlFor="birth-date">Birth date<input id="birth-date" name="birth-date" type="date" max={localDateString()} key={settings?.birthDate ?? ""} defaultValue={settings?.birthDate ?? ""} required disabled={!settings || restoring} /></label>
        <button className="primary" type="submit" disabled={!settings || restoring}>Save birth date</button>
      </form>
    </section>

    <section className="settings-card" aria-labelledby="backup-heading">
      <h2 id="backup-heading">Backup and restore</h2>
      <a className="button-link" href="/api/backup">Export backup</a>
      <form className="backup-controls" onSubmit={(event) => { event.preventDefault(); if (selectedBackup) setConfirmRestore(true); }}>
        <label htmlFor="restore-backup">Restore backup file</label>
        <input id="restore-backup" type="file" accept=".json,application/json" onChange={(event) => { void selectFile(event.currentTarget.files?.[0]); }} />
        <p aria-live="polite">{preview}</p>
        <button className="danger" type="submit" disabled={!selectedBackup || restoring}>Restore backup</button>
      </form>
    </section>

    <section className="settings-card" aria-labelledby="types-heading">
      <h2 id="types-heading">Thought types</h2>
      <form className="type-form" onSubmit={(event) => { void addType(event); }}>
        <label htmlFor="new-thought-type">New thought type<input ref={addInput} id="new-thought-type" maxLength={50} value={newName} onChange={(event) => setNewName(event.target.value)} /></label>
        <button className="primary" type="submit">Add type</button>
      </form>
      <p>Deleting a type does not delete writing; it becomes Uncategorized.</p>
      {!types && !loadingError && <p role="status">Loading thought types…</p>}
      {types && <ul className="type-list">{types.map((type) => <li key={type.id}>
        <input ref={(node) => { typeInputs.current[type.id] = node; }} aria-label={`Thought type ${type.name}`} maxLength={50} value={names[type.id] ?? type.name} onChange={(event) => setNames((current) => ({ ...current, [type.id]: event.target.value }))} />
        <button type="button" onClick={() => { void renameType(type); }}>Rename</button>
        <button className="danger" type="button" onClick={() => setDeleting(type)}>Delete</button>
      </li>)}</ul>}
    </section>

    {confirmRestore && <ConfirmDialog title="Please confirm" description="Restore this backup? Current data will be replaced." confirmLabel="Restore backup" onClose={() => setConfirmRestore(false)} onConfirm={async () => {
      setRestoring(true);
      try {
        await lastSettingsSave.current;
        const counts = await api<RestoreCounts>("/api/restore", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(selectedBackup) });
        setStatus(`Restored ${countText(counts)}`, "success");
        try { await load(); } catch (cause) { setLoadingError(cause instanceof Error ? cause.message : "Unable to reload settings."); }
      } finally { setRestoring(false); }
    }} />}
    {deleting && <ConfirmDialog title="Please confirm" description={`Delete ${deleting.name}? Its writing will become Uncategorized.`} confirmLabel="Delete type" onClose={() => setDeleting(null)} onConfirm={async () => {
      await api<null>(`/api/thought-types/${deleting.id}`, { method: "DELETE" });
      setTypes((current) => current?.filter((type) => type.id !== deleting.id) ?? []);
      setStatus("Thought type deleted.", "success");
      requestAnimationFrame(() => addInput.current?.focus());
    }} />}
  </>;
}
