"use client";

import { useEffect, useLayoutEffect, useRef, useState, type FormEvent } from "react";
import { createPortal } from "react-dom";
import { useDaybook } from "../../components/app-shell";
import { useIsClient } from "../../components/use-client-value";
import { localDateString } from "../../lib/dates";
import type { WishlistItem } from "../../lib/types";
import type { WishlistPayload } from "../../lib/wishlist";


// A YYYY-MM-DD value read as a local calendar day, shown the way the wishlist cards show dates.
function rangeDate(date: string): string {
  const value = new Date(`${date}T00:00:00`);
  return Number.isNaN(value.getTime()) ? date : value.toLocaleDateString(undefined, { year: "numeric", month: "short", day: "numeric" });
}
export function WishlistDialog({ item, writeItem, onClose, onSaved, onDelete }: {
  item: WishlistItem | null;
  writeItem(item: WishlistItem, changes: Partial<WishlistPayload>): Promise<WishlistItem>;
  onClose(): void;
  onSaved(item: WishlistItem): void;
  onDelete(item: WishlistItem): void;
}) {
  const { api } = useDaybook();
  const dialog = useRef<HTMLDialogElement>(null);
  const invoker = useRef<HTMLElement | null>(null);
  const closeAction = useRef(onClose);
  useLayoutEffect(() => { closeAction.current = onClose; });
  const mounted = useIsClient();
  const [title, setTitle] = useState(item?.title ?? "");
  const [notes, setNotes] = useState(item?.notes ?? "");
  const [status, setStatus] = useState(item?.completedAt ? "completed" : item?.droppedAt ? "dropped" : "active");
  const [statusChanged, setStatusChanged] = useState(false);
  const [startsOn, setStartsOn] = useState(item?.startsOn ?? localDateString());
  const [endsOn, setEndsOn] = useState(item?.endsOn ?? localDateString());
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
    element.querySelector<HTMLInputElement>("input")?.focus();
    return () => { element.removeEventListener("close", close); if (element.open) element.close(); };
  }, [mounted]);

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
      setError(cause instanceof Error ? cause.message : "Unable to save this item.");
      setPending(false);
    }
  };

  return mounted ? createPortal(<dialog className="wishlist-dialog" ref={dialog} aria-labelledby="wishlist-dialog-title" aria-describedby="wishlist-dialog-description" onCancel={(event) => { if (pending) event.preventDefault(); }}>
    <form className="dialog-form" onSubmit={save}>
      <h2 id="wishlist-dialog-title">{item ? "Edit wishlist item" : "New wishlist item"}</h2>
      <p id="wishlist-dialog-description">Choose when this wish belongs, and add any detail you want to remember.</p>
      {error && <p role="alert" className="dialog-error">{error}</p>}
      <label htmlFor="wishlist-title">Title</label>
      <input id="wishlist-title" value={title} maxLength={200} required onChange={(event) => setTitle(event.target.value)} />
      <label htmlFor="wishlist-notes">Notes (optional)</label>
      <textarea id="wishlist-notes" rows={4} value={notes} onChange={(event) => setNotes(event.target.value)} />
      <label htmlFor="wishlist-status">Status</label>
      <select id="wishlist-status" value={status} onChange={(event) => { setStatus(event.target.value); setStatusChanged(true); }}>
        <option value="active">Active</option><option value="completed">Completed</option><option value="dropped">Dropped</option>
      </select>
      <label htmlFor="wishlist-starts-on">Starts on</label>
      <input id="wishlist-starts-on" type="date" value={startsOn} required onChange={(event) => setStartsOn(event.target.value)} />
      <label htmlFor="wishlist-ends-on">Ends on</label>
      <input id="wishlist-ends-on" type="date" min={startsOn} value={endsOn} required onChange={(event) => setEndsOn(event.target.value)} />
      <p className="wishlist-range" aria-live="polite">{startsOn && endsOn ? `From ${rangeDate(startsOn)} to ${rangeDate(endsOn)}` : "Choose a start and end date."}</p>
      <div className="dialog-actions">
        <button type="button" disabled={pending} onClick={() => dialog.current?.close()}>Cancel</button>
        <button type="submit" className="primary" disabled={pending}>{item ? "Save changes" : "Add item"}</button>
        {item && <button type="button" className="danger" disabled={pending} onClick={() => { dialog.current?.close(); if (invoker.current?.isConnected) invoker.current.focus(); onDelete(item); }}>Delete item</button>}
      </div>
    </form>
  </dialog>, document.body) : null;
}
