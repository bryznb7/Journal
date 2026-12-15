"use client";

import { useEffect, useMemo, useRef, useState, type FormEvent } from "react";
import { createPortal } from "react-dom";
import { useDaybook, type DaybookContext } from "../../components/app-shell";
import { useIsClient } from "../../components/use-client-value";
import { ConfirmDialog } from "../../components/confirm-dialog";
import { createTypeRenamer } from "../../lib/settings";
import type { ThoughtType } from "../../lib/types";
import { TypeDot } from "./type-dot";
import styles from "./thought-types-dialog.module.css";

function ThoughtTypeRow({ type, types, api, setStatus, onSaved, onDelete, disabled }: {
  type: ThoughtType;
  types: ThoughtType[];
  api: DaybookContext["api"];
  setStatus: DaybookContext["setStatus"];
  onSaved(type: ThoughtType): void;
  onDelete(type: ThoughtType): void;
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
  };

  return <li className={styles.row}>
    <TypeDot types={types} typeId={type.id} />
    <input ref={input} className={styles.input} aria-label={`Thought type ${type.name}`} maxLength={50} value={name} disabled={saving || disabled}
      onChange={(event) => { if (!renamer.pending() && !disabled) setName(event.target.value); }}
      onKeyDown={(event) => { if (event.key === "Enter") { event.preventDefault(); void rename(); } }} />
    <button type="button" className="secondary" disabled={saving || disabled} onClick={() => { void rename(); }}>Rename</button>
    <button className="danger" type="button" disabled={saving || disabled} onClick={() => onDelete(type)}>Delete</button>
  </li>;
}

export function ThoughtTypesDialog({ types, onTypesChange, onClosed }: {
  types: ThoughtType[];
  onTypesChange(update: (current: ThoughtType[]) => ThoughtType[]): void;
  onClosed(): void;
}) {
  const { api, settingsLocked, setStatus } = useDaybook();
  const dialog = useRef<HTMLDialogElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const addInput = useRef<HTMLInputElement>(null);
  const [open, setOpen] = useState(false);
  const [changed, setChanged] = useState(false);
  const [newName, setNewName] = useState("");
  const [adding, setAdding] = useState(false);
  const [deleting, setDeleting] = useState<ThoughtType | null>(null);
  const mounted = useIsClient();

  useEffect(() => {
    const element = dialog.current;
    if (!element) return;
    if (open && !element.open) element.showModal();
    if (!open && element.open) element.close();
  }, [open]);

  const close = () => {
    setOpen(false);
    setNewName("");
    if (changed) { setChanged(false); onClosed(); }
    trigger.current?.focus();
  };

  const addType = async (event: FormEvent) => {
    event.preventDefault();
    if (adding || settingsLocked) return;
    setAdding(true);
    try {
      const created = await api<ThoughtType>("/api/thought-types", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ name: newName }) });
      onTypesChange((current) => [...current, created]);
      setChanged(true);
      setNewName("");
      setStatus("Thought type added.", "success");
    } catch (cause) {
      setStatus(cause instanceof Error ? cause.message : "Unable to add thought type.", "error");
    } finally {
      setAdding(false);
      addInput.current?.focus();
    }
  };

  return <>
    <button ref={trigger} type="button" className={`secondary ${styles.trigger}`} aria-haspopup="dialog" onClick={() => setOpen(true)}>Manage types</button>
    {mounted && createPortal(<dialog ref={dialog} className={styles.dialog} aria-labelledby="types-dialog-title" onClose={() => { if (open) close(); }}>
      <div className={styles.head}>
        <h2 id="types-dialog-title" className={styles.title}>Thought types</h2>
        <button type="button" className="secondary" onClick={close}>Done</button>
      </div>
      <p className={styles.note}>Deleting a type keeps its thoughts; they become Uncategorized.</p>
      <form className={styles.add} onSubmit={(event) => { void addType(event); }}>
        <label className="visually-hidden" htmlFor="new-thought-type">New thought type</label>
        <input ref={addInput} className={styles.input} id="new-thought-type" placeholder="New type, e.g. Dream" maxLength={50} value={newName} disabled={adding || settingsLocked} onChange={(event) => setNewName(event.target.value)} />
        <button className="primary" type="submit" disabled={adding || settingsLocked}>Add type</button>
      </form>
      {types.length
        ? <ul className={styles.list}>{types.map((type) => <ThoughtTypeRow key={type.id} type={type} types={types} api={api} setStatus={setStatus} disabled={settingsLocked}
            onSaved={(saved) => { onTypesChange((current) => current.map((item) => item.id === saved.id ? saved : item)); setChanged(true); }}
            onDelete={setDeleting} />)}</ul>
        : <p className={styles.note}>No types yet. Add one to start sorting your thoughts.</p>}
    </dialog>, document.body)}
    {deleting && <ConfirmDialog title="Delete this type?" description={`${deleting.name} is deleted. Its writing stays and becomes Uncategorized.`} confirmLabel="Delete type" onClose={() => setDeleting(null)} onConfirm={async () => {
      if (settingsLocked) return;
      await api<null>(`/api/thought-types/${deleting.id}`, { method: "DELETE" });
      onTypesChange((current) => current.filter((type) => type.id !== deleting.id));
      setChanged(true);
      setStatus("Thought type deleted.", "success");
      requestAnimationFrame(() => addInput.current?.focus());
    }} />}
  </>;
}
