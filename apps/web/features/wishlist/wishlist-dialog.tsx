"use client";

import { useEffect, useLayoutEffect, useRef, useState, type FormEvent } from "react";
import { createPortal } from "react-dom";
import { useDaybook } from "../../components/app-shell";
import { useIsClient } from "../../components/use-client-value";
import { dayRange } from "../../lib/dates";
import type { WishlistItem } from "../../lib/types";
import { goalEndsOn, newGoalDates, type WishlistPayload } from "../../lib/wishlist";
import styles from "./wishlist-dialog.module.css";

export function WishlistDialog({ item, initialTitle = "", focusField = "title", writeItem, onClose, onSaved, onDelete }: {
  item: WishlistItem | null;
  initialTitle?: string;
  focusField?: "title" | "endsOn";
  writeItem(item: WishlistItem, changes: Partial<WishlistPayload>): Promise<WishlistItem>;
  onClose(): void;
  onSaved(item: WishlistItem): void;
  onDelete(item: WishlistItem): void;
}) {
  const { api, today } = useDaybook();
  const dialog = useRef<HTMLDialogElement>(null);
  const invoker = useRef<HTMLElement | null>(null);
  const closeAction = useRef(onClose);
  useLayoutEffect(() => { closeAction.current = onClose; });
  const mounted = useIsClient();
  const [title, setTitle] = useState(item?.title ?? initialTitle);
  const [notes, setNotes] = useState(item?.notes ?? "");
  const [status, setStatus] = useState(item?.completedAt ? "completed" : item?.droppedAt ? "dropped" : "active");
  const [statusChanged, setStatusChanged] = useState(false);
  const [startsOn, setStartsOn] = useState(item?.startsOn ?? newGoalDates(today).startsOn);
  const [endsOn, setEndsOn] = useState(item?.endsOn ?? newGoalDates(today).endsOn);
  const [endChosen, setEndChosen] = useState(item !== null);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    if (!mounted) return;
    const element = dialog.current;
    if (!element) return;
    invoker.current = document.activeElement as HTMLElement | null;
    const close = () => {
      closeAction.current();
      if (invoker.current?.isConnected) invoker.current.focus();
    };
    element.addEventListener("close", close);
    element.showModal();
    element.querySelector<HTMLInputElement>(focusField === "endsOn" ? "#wishlist-ends-on" : "input")?.focus();
    return () => { element.removeEventListener("close", close); if (element.open) element.close(); };
  }, [mounted, focusField]);

  const save = async (event: FormEvent) => {
    event.preventDefault();
    if (pending) return;
    const completedAt = status === "completed" ? item?.completedAt ?? new Date().toISOString() : null;
    const droppedAt = status === "dropped" ? item?.droppedAt ?? new Date().toISOString() : null;
    const changes = { title, notes, startsOn, endsOn, ...(statusChanged ? { completedAt, droppedAt } : {}) };
    setPending(true);
    setError("");
    try {
      const saved = item ? await writeItem(item, changes) : await api<WishlistItem>("/api/wishlist", {
        method: "POST", headers: { "content-type": "application/json" },
        body: JSON.stringify({ ...changes, completedAt, droppedAt, category: "Uncategorized", progress: 0 } satisfies WishlistPayload)
      });
      dialog.current?.close();
      onSaved(saved);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Unable to save this goal.");
      setPending(false);
    }
  };

  return mounted ? createPortal(<dialog className={styles.dialog} ref={dialog} aria-labelledby="wishlist-dialog-title" aria-describedby="wishlist-dialog-description" onCancel={(event) => { if (pending) event.preventDefault(); }}>
    <form className={styles.form} onSubmit={save}>
      <h2 id="wishlist-dialog-title" className={styles.title}>{item ? "Edit goal" : "New goal"}</h2>
      <p id="wishlist-dialog-description" className={styles.description}>Choose when this goal starts and ends, and add any detail you want to remember.</p>
      {error && <p role="alert" className="field-error">{error}</p>}
      <div className="field">
        <label htmlFor="wishlist-title">Title</label>
        <input id="wishlist-title" value={title} maxLength={200} required onChange={(event) => setTitle(event.target.value)} />
      </div>
      <div className="field">
        <label htmlFor="wishlist-notes">Notes (optional)</label>
        <textarea id="wishlist-notes" rows={4} className={styles.notes} value={notes} onChange={(event) => setNotes(event.target.value)} />
      </div>
      <div className="field">
        <label htmlFor="wishlist-status">Status</label>
        <select id="wishlist-status" value={status} onChange={(event) => { setStatus(event.target.value); setStatusChanged(true); }}>
          <option value="active">Working on</option><option value="completed">Done</option><option value="dropped">Set aside</option>
        </select>
      </div>
      <div className={styles.dates}>
        <div className="field">
          <label htmlFor="wishlist-starts-on">Starts on</label>
          <input id="wishlist-starts-on" type="date" value={startsOn} required onChange={(event) => { const next = event.target.value; setStartsOn(next); if (!endChosen && next) setEndsOn(goalEndsOn(next)); }} />
        </div>
        <div className="field">
          <label htmlFor="wishlist-ends-on">Ends on</label>
          <input id="wishlist-ends-on" type="date" min={startsOn} value={endsOn} required onChange={(event) => { setEndsOn(event.target.value); setEndChosen(true); }} />
        </div>
      </div>
      <p className="field-hint" aria-live="polite">{startsOn && endsOn ? `From ${dayRange(startsOn, endsOn, today)}` : "Choose a start and end date."}</p>
      <div className={styles.actions}>
        {item && <button type="button" className={`danger ${styles.delete}`} disabled={pending} onClick={() => { dialog.current?.close(); if (invoker.current?.isConnected) invoker.current.focus(); onDelete(item); }}>Delete goal</button>}
        <button type="button" className="secondary" disabled={pending} onClick={() => dialog.current?.close()}>Cancel</button>
        <button type="submit" className="primary" disabled={pending}>{item ? "Save changes" : "Add goal"}</button>
      </div>
    </form>
  </dialog>, document.body) : null;
}
