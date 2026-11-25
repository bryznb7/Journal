"use client";

import { useRouter, useSearchParams } from "next/navigation";
import { useEffect, useMemo, useRef, useState, type KeyboardEvent } from "react";
import { useDaybook } from "../../components/app-shell";
import { ConfirmDialog } from "../../components/confirm-dialog";
import { useResetOn } from "../../components/use-reset-on";
import { PageHead } from "../../components/page-head";
import { sectionIcon } from "../../components/icons";
import { StatusPill } from "../../components/status-pill";
import { localDateString } from "../../lib/dates";
import type { WishlistItem } from "../../lib/types";
import { createWishlistItemWriter, goalStatus, wishlistMatchesFilter, wishlistQueryAction, wishlistRemove, wishlistUpsert, wishlistEmptyText, type WishlistFilter, type WishlistPayload } from "../../lib/wishlist";
import { WishlistDialog } from "./wishlist-dialog";

const tabs: { filter: WishlistFilter; label: string }[] = [
  { filter: "all", label: "All" },
  { filter: "active", label: "Active" },
  { filter: "complete", label: "Completed" },
  { filter: "dropped", label: "Dropped" }
];

export function WishlistPage() {
  const { api, setStatus } = useDaybook();
  const router = useRouter();
  const params = useSearchParams();
  const queryItem = params.get("item");
  const queryNew = params.get("new");
  const queryKey = params.toString();
  const add = useRef<HTMLButtonElement>(null);
  const focusAfterRender = useRef<string | null>(null);
  const handledQuery = useRef<string | null>(null);
  const refreshVersion = useRef(0);
  const [items, setItems] = useState<WishlistItem[] | null>(null);
  const [filter, setFilter] = useState<WishlistFilter>("all");
  const [error, setError] = useState("");
  const [revision, setRevision] = useState(0);
  const [pending, setPending] = useState<Set<string>>(() => new Set());
  const [editing, setEditing] = useState<WishlistItem | "new" | null>(null);
  const [deleting, setDeleting] = useState<WishlistItem | null>(null);
  const writeItem = useMemo(() => createWishlistItemWriter((id, payload) => api<WishlistItem>(`/api/wishlist/${id}`, {
    method: "PUT", headers: { "content-type": "application/json" }, body: JSON.stringify(payload)
  })), [api]);

  useResetOn([api, revision], () => setError(""));
  useEffect(() => {
    const controller = new AbortController();
    const version = ++refreshVersion.current;
    api<WishlistItem[]>("/api/wishlist", { signal: controller.signal }).then((loaded) => {
      if (!controller.signal.aborted && version === refreshVersion.current) setItems(loaded);
    }).catch((cause: Error) => {
      if (!controller.signal.aborted && version === refreshVersion.current && cause.name !== "AbortError") setError(cause.message || "Unable to load wishlist.");
    });
    return () => controller.abort();
  }, [api, revision]);

  useEffect(() => {
    if (!queryKey) { handledQuery.current = null; return; }
    const action = wishlistQueryAction(queryNew, queryItem, items);
    if (!action || handledQuery.current === queryKey) return;
    handledQuery.current = queryKey;
    router.replace("/wishlist", { scroll: false });
    if (action.openNew) {
      add.current?.focus();
      // eslint-disable-next-line react-hooks/set-state-in-effect -- a one-shot action from the URL: it also rewrites the URL and moves focus, so it runs after commit
      setEditing("new");
    } else if (action.focusId) {
      setFilter("all");
      const targetId = action.focusId;
      focusAfterRender.current = targetId;
      requestAnimationFrame(() => {
        const target = document.getElementById(targetId) ?? document.getElementById("wishlist-filter-all");
        target?.focus();
        if (target && focusAfterRender.current === targetId) focusAfterRender.current = null;
      });
    }
  }, [items, queryItem, queryKey, queryNew, router]);

  useEffect(() => {
    if (!items || editing || deleting || !focusAfterRender.current) return;
    const target = document.getElementById(focusAfterRender.current) ?? document.getElementById(`wishlist-filter-${filter}`);
    target?.focus();
    if (target) focusAfterRender.current = null;
  }, [items, filter, editing, deleting]);

  const selectTab = (next: WishlistFilter) => {
    focusAfterRender.current = `wishlist-filter-${next}`;
    setFilter(next);
  };

  const tabKeyDown = (event: KeyboardEvent<HTMLButtonElement>, index: number) => {
    const next = event.key === "ArrowRight" ? (index + 1) % tabs.length
      : event.key === "ArrowLeft" ? (index + tabs.length - 1) % tabs.length
      : event.key === "Home" ? 0 : event.key === "End" ? tabs.length - 1 : null;
    if (next === null) return;
    event.preventDefault();
    selectTab(tabs[next].filter);
  };

  const refresh = async (focusId: string) => {
    const version = ++refreshVersion.current;
    try {
      const loaded = await api<WishlistItem[]>("/api/wishlist");
      if (version !== refreshVersion.current) return;
      focusAfterRender.current = focusId;
      setItems(loaded);
      setError("");
    } catch (cause) {
      if (version === refreshVersion.current) setError(cause instanceof Error ? cause.message : "Unable to load wishlist.");
    }
  };

  const update = async (item: WishlistItem, key: string, changes: Partial<WishlistPayload>) => {
    setPending((current) => new Set(current).add(key));
    try {
      const saved = await writeItem(item, changes);
      focusAfterRender.current = `wishlist-item-${item.id}`;
      setItems((current) => wishlistUpsert(current ?? [], saved));
      await refresh(`wishlist-item-${item.id}`);
    } catch (cause) {
      setStatus(cause instanceof Error ? cause.message : "Unable to update this item.", "error");
      throw cause;
    } finally {
      setPending((current) => { const next = new Set(current); next.delete(key); return next; });
    }
  };

  const today = localDateString();
  return <>
    <PageHead icon={sectionIcon("wishlist")} title="Wishlist" sub="Things you are working toward">
      <button ref={add} type="button" className="primary" onClick={() => setEditing("new")}>Add item</button>
    </PageHead>
    {error && <div role="alert"><p>{error}</p><button type="button" onClick={() => setRevision((value) => value + 1)}>Retry wishlist</button></div>}
    {!items && !error && <p role="status">Loading wishlist…</p>}
    {items && <>
      <div className="wishlist-tabs" role="tablist" aria-label="Wishlist status">
        {tabs.map(({ filter: tab, label }, index) => <button key={tab} id={`wishlist-filter-${tab}`} type="button" role="tab" aria-selected={filter === tab} aria-controls="wishlist-panel" tabIndex={filter === tab ? 0 : -1} onClick={() => selectTab(tab)} onKeyDown={(event) => tabKeyDown(event, index)}>{label} ({items.filter((item) => wishlistMatchesFilter(item, tab)).length})</button>)}
      </div>
      <section className="wishlist-list" id="wishlist-panel" role="tabpanel" tabIndex={0} aria-labelledby={`wishlist-filter-${filter}`}>
        {items.filter((item) => wishlistMatchesFilter(item, filter)).map((item) => {
          const dateOptions: Intl.DateTimeFormatOptions = { year: "numeric", month: "short", day: "numeric" };
          const dateRange = [item.startsOn, item.endsOn].map((date) => new Date(`${date}T00:00:00`).toLocaleDateString(undefined, dateOptions)).join(" to ");
          const achieved = item.completedAt ? `Achieved on ${new Date(item.completedAt).toLocaleDateString()}` : "";
          const completeKey = `${item.id}:complete`;
          const dropKey = `${item.id}:drop`;
          return <article key={item.id} id={`wishlist-item-${item.id}`} tabIndex={-1} aria-labelledby={`wishlist-heading-${item.id}`} className={`card wishlist-card wishlist-${item.state}`}>
            <div className="wishlist-card-heading"><label className="check-control"><input key={item.completedAt ?? "incomplete"} type="checkbox" aria-label={`Mark ${item.title} ${item.completedAt ? "incomplete" : "complete"}`} defaultChecked={Boolean(item.completedAt)} disabled={pending.has(completeKey)} onChange={async (event) => {
              const checkbox = event.currentTarget;
              const checked = checkbox.checked;
              try { await update(item, completeKey, { completedAt: checked ? new Date().toISOString() : null, droppedAt: null }); }
              catch { if (checkbox.isConnected) checkbox.checked = !checked; }
            }} /></label>
              <div className="wishlist-text">
                <h3 id={`wishlist-heading-${item.id}`} title={item.title}>{item.title}</h3>
                <p className="wishlist-notes">{item.notes}</p>
              </div>
            </div>
            <span className="tag">{item.category}</span>
            <span className="progress"><span className="bar"><i style={{ width: `${item.progress}%` }} /></span>{item.progress}%</span>
            <p className="wishlist-meta">{dateRange}{achieved && <small>{achieved}</small>}</p>
            <p className="wishlist-state"><StatusPill status={goalStatus(item, today)} /></p>
            <div className="wishlist-actions">
              <button type="button" onClick={() => setEditing(item)}>Edit</button>
              <button type="button" disabled={pending.has(dropKey)} onClick={() => { void update(item, dropKey, { droppedAt: item.droppedAt ? null : new Date().toISOString(), completedAt: null }).catch(() => {}); }}>{item.droppedAt ? "Restore" : "Drop"}</button>
              <button type="button" className="danger" onClick={() => setDeleting(item)}>Delete</button>
            </div>
          </article>;
        })}
        {!items.some((item) => wishlistMatchesFilter(item, filter)) && <p>{wishlistEmptyText(items.length)}</p>}
      </section>
    </>}
    {editing && <WishlistDialog key={editing === "new" ? "new" : editing.id} item={editing === "new" ? null : editing} writeItem={writeItem} onClose={() => setEditing(null)} onSaved={(saved) => {
      focusAfterRender.current = `wishlist-item-${saved.id}`;
      setItems((current) => wishlistUpsert(current ?? [], saved));
      void refresh(`wishlist-item-${saved.id}`);
    }} onDelete={(item) => { setEditing(null); setDeleting(item); }} />}
    {deleting && <ConfirmDialog title="Please confirm" description={`Delete ${deleting.title}? This cannot be undone.`} confirmLabel="Delete item" onClose={() => setDeleting(null)} onConfirm={async () => {
      await api<null>(`/api/wishlist/${deleting.id}`, { method: "DELETE" });
      focusAfterRender.current = `wishlist-filter-${filter}`;
      setItems((current) => current ? wishlistRemove(current, deleting.id) : []);
      await refresh(`wishlist-filter-${filter}`);
    }} />}
  </>;
}
