"use client";

import { useRouter, useSearchParams } from "next/navigation";
import { useEffect, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent } from "react";
import { useNowment } from "../../components/app-shell";
import { ConfirmDialog } from "../../components/confirm-dialog";
import { icons } from "../../components/icons";
import { useResetOn } from "../../components/use-reset-on";
import { PageHead } from "../../components/page-head";
import { localDateString } from "../../lib/dates";
import type { WishlistItem } from "../../lib/types";
import { createWishlistItemWriter, wishlistCountLine, wishlistEmptyText, wishlistFilters, wishlistMatchesFilter, wishlistOrder, wishlistQueryAction, wishlistRemove, wishlistStarters, wishlistUpsert, type WishlistFilter, type WishlistPayload } from "../../lib/wishlist";
import { WishlistDialog } from "./wishlist-dialog";
import { WishlistRow } from "./wishlist-row";
import styles from "./wishlist-page.module.css";

const saveDelay = 600;
const undoDelay = 8000;

type Undo = { item: WishlistItem; message: string };

export function WishlistPage() {
  const { api, setStatus, kept } = useNowment();
  const router = useRouter();
  const params = useSearchParams();
  const queryItem = params.get("item");
  const queryNew = params.get("new");
  const queryKey = params.toString();
  const add = useRef<HTMLButtonElement>(null);
  const focusAfterRender = useRef<string | null>(null);
  const handledQuery = useRef<string | null>(null);
  const refreshVersion = useRef(0);
  const saveTimers = useRef(new Map<number, ReturnType<typeof setTimeout>>());
  const draftValues = useRef(new Map<number, number>());
  const savesInFlight = useRef(0);
  const [items, setItems] = useState<WishlistItem[] | null>(null);
  const itemsRef = useRef(items);
  const [filter, setFilter] = useState<WishlistFilter>("active");
  const [error, setError] = useState("");
  const [revision, setRevision] = useState(0);
  const [pending, setPending] = useState<Set<string>>(() => new Set());
  const [drafts, setDrafts] = useState<ReadonlyMap<number, number>>(() => new Map());
  const [saveState, setSaveState] = useState<"" | "saving" | "saved">("");
  const [openId, setOpenId] = useState<number | null>(null);
  const [undo, setUndo] = useState<Undo | null>(null);
  const [undoHeld, setUndoHeld] = useState(false);
  const [editing, setEditing] = useState<WishlistItem | "new" | null>(null);
  const [editField, setEditField] = useState<"title" | "endsOn">("title");
  const [newTitle, setNewTitle] = useState("");
  const [deleting, setDeleting] = useState<WishlistItem | null>(null);
  const writeItem = useMemo(() => createWishlistItemWriter((id, payload) => api<WishlistItem>(`/api/wishlist/${id}`, {
    method: "PUT", headers: { "content-type": "application/json" }, body: JSON.stringify(payload)
  })), [api]);
  const writeItemRef = useRef(writeItem);

  useLayoutEffect(() => { itemsRef.current = items; writeItemRef.current = writeItem; });

  useResetOn([api, revision], () => setError(""));
  useEffect(() => {
    const controller = new AbortController();
    const version = ++refreshVersion.current;
    api<WishlistItem[]>("/api/wishlist", { signal: controller.signal }).then((loaded) => {
      if (!controller.signal.aborted && version === refreshVersion.current) setItems(loaded);
    }).catch((cause: Error) => {
      if (!controller.signal.aborted && version === refreshVersion.current && cause.name !== "AbortError") setError(cause.message || "Unable to load goals.");
    });
    return () => controller.abort();
  }, [api, revision]);

  useEffect(() => {
    const timers = saveTimers.current;
    const values = draftValues.current;
    return () => {
      for (const [id, timer] of timers) {
        clearTimeout(timer);
        const item = itemsRef.current?.find((entry) => entry.id === id);
        const value = values.get(id);
        if (item && value !== undefined) void writeItemRef.current(item, { progress: value }).catch(() => undefined);
      }
      timers.clear();
    };
  }, []);

  useEffect(() => {
    if (!queryKey) { handledQuery.current = null; return; }
    const action = wishlistQueryAction(queryNew, queryItem, items);
    if (!action || handledQuery.current === queryKey) return;
    handledQuery.current = queryKey;
    router.replace("/wishlist", { scroll: false });
    if (action.openNew) {
      add.current?.focus();
      requestAnimationFrame(() => { setNewTitle(""); setEditing("new"); });
    } else if (action.focusId) {
      const targetId = action.focusId;
      focusAfterRender.current = targetId;
      requestAnimationFrame(() => {
        setFilter("all");
        const target = document.getElementById(targetId);
        target?.focus();
        if (target && focusAfterRender.current === targetId) focusAfterRender.current = null;
      });
    }
  }, [items, queryItem, queryKey, queryNew, router]);

  useEffect(() => {
    if (!items || editing || deleting || !focusAfterRender.current) return;
    const target = document.getElementById(focusAfterRender.current) ?? document.getElementById(`wishlist-filter-${filter}`) ?? document.getElementById("wishlist-add");
    target?.focus();
    if (target) focusAfterRender.current = null;
  }, [items, filter, editing, deleting, openId, undo]);

  useEffect(() => {
    if (!undo || undoHeld) return;
    const timer = setTimeout(() => setUndo(null), undoDelay);
    return () => clearTimeout(timer);
  }, [undo, undoHeld]);

  const selectTab = (next: WishlistFilter) => {
    focusAfterRender.current = `wishlist-filter-${next}`;
    setFilter(next);
  };

  const tabKeyDown = (event: KeyboardEvent<HTMLButtonElement>, index: number) => {
    const count = wishlistFilters.length;
    const next = event.key === "ArrowRight" ? (index + 1) % count
      : event.key === "ArrowLeft" ? (index + count - 1) % count
      : event.key === "Home" ? 0 : event.key === "End" ? count - 1 : null;
    if (next === null) return;
    event.preventDefault();
    selectTab(wishlistFilters[next].filter);
  };

  const refresh = async (focusId: string | null) => {
    const version = ++refreshVersion.current;
    try {
      const loaded = await api<WishlistItem[]>("/api/wishlist");
      if (version !== refreshVersion.current) return;
      if (focusId) focusAfterRender.current = focusId;
      setItems(loaded);
      setError("");
    } catch (cause) {
      if (version === refreshVersion.current) setError(cause instanceof Error ? cause.message : "Unable to load goals.");
    }
  };

  const update = async (item: WishlistItem, key: string, changes: Partial<WishlistPayload>, focusId: string | null) => {
    setPending((current) => new Set(current).add(key));
    try {
      const saved = await writeItem(item, changes);
      if (focusId) focusAfterRender.current = focusId;
      setItems((current) => wishlistUpsert(current ?? [], saved));
      await refresh(focusId);
      return saved;
    } catch (cause) {
      setStatus(cause instanceof Error ? cause.message : "Unable to update this goal.", "error");
      throw cause;
    } finally {
      setPending((current) => { const next = new Set(current); next.delete(key); return next; });
    }
  };

  const dropDraft = (id: number, value: number) => {
    if (draftValues.current.get(id) !== value) return;
    draftValues.current.delete(id);
    setDrafts((current) => { const next = new Map(current); next.delete(id); return next; });
  };

  const takeDraft = (id: number) => {
    const timer = saveTimers.current.get(id);
    if (timer) clearTimeout(timer);
    saveTimers.current.delete(id);
    return draftValues.current.get(id);
  };

  const saveProgress = (id: number) => {
    const value = takeDraft(id);
    const item = itemsRef.current?.find((entry) => entry.id === id);
    if (value === undefined || !item) return;
    savesInFlight.current += 1;
    setSaveState("saving");
    let saved = false;
    update(item, `${id}:progress`, { progress: value }, null).then(() => { saved = true; }, () => undefined).finally(() => {
      dropDraft(id, value);
      savesInFlight.current -= 1;
      if (savesInFlight.current === 0) setSaveState(saved ? "saved" : "");
    });
  };

  const changeProgress = (item: WishlistItem, value: number) => {
    kept.empty();
    draftValues.current.set(item.id, value);
    setDrafts((current) => new Map(current).set(item.id, value));
    setSaveState("");
    const timer = saveTimers.current.get(item.id);
    if (timer) clearTimeout(timer);
    saveTimers.current.set(item.id, setTimeout(() => saveProgress(item.id), saveDelay));
  };

  const changeState = async (item: WishlistItem, changes: Pick<WishlistPayload, "completedAt" | "droppedAt">, message: string) => {
    const draft = takeDraft(item.id);
    try {
      await update(item, `${item.id}:state`, draft === undefined ? changes : { ...changes, progress: draft }, null);
      if (draft !== undefined) dropDraft(item.id, draft);
      focusAfterRender.current = "wishlist-undo";
      setOpenId(null);
      setUndo({ item, message });
    } catch {
      if (draft !== undefined) dropDraft(item.id, draft);
    }
  };

  const undoChange = async () => {
    if (!undo) return;
    const { item } = undo;
    setUndo(null);
    setUndoHeld(false);
    await update(item, `${item.id}:state`, { completedAt: item.completedAt, droppedAt: item.droppedAt }, `wishlist-item-${item.id}`).catch(() => undefined);
  };

  const openEditor = (item: WishlistItem, field: "title" | "endsOn" = "title") => {
    if (saveTimers.current.has(item.id)) saveProgress(item.id);
    setEditField(field);
    setEditing(itemsRef.current?.find((entry) => entry.id === item.id) ?? item);
  };

  const startNew = (title: string) => {
    setNewTitle(title);
    setEditing("new");
  };

  const today = localDateString();
  const empty = items !== null && items.length === 0;
  const addButton = <button ref={add} id="wishlist-add" type="button" className="primary" onClick={() => startNew("")}>{icons.plus}Add a goal</button>;
  const shown = items ? wishlistOrder(items, filter) : [];
  return <div className={styles.screen}>
    <PageHead section="wishlist" title="Goals" sub="The things you would like to do, and how far along each one is.">
      {!empty && addButton}
    </PageHead>
    {error && <div role="alert" className={styles.error}><p>{error}</p><button type="button" className="secondary" onClick={() => setRevision((value) => value + 1)}>Retry goals</button></div>}
    {!items && !error && <p role="status" className={styles.loading}>Loading goals…</p>}
    {empty && <section className={`leaf ${styles.welcome}`} aria-labelledby="wishlist-welcome">
      <h2 id="wishlist-welcome" className={styles.welcomeTitle}>Start with one thing you would like to do</h2>
      <p className={styles.welcomeText}>Give it a start and an end date, then move its progress along whenever you feel like it. There is no schedule to keep up with.</p>
      {addButton}
      <div className={styles.starters}>
        <p id="wishlist-starters" className={styles.startersLabel}>Or begin with</p>
        <ul className={styles.starterList} aria-labelledby="wishlist-starters">
          {wishlistStarters.map((title) => <li key={title}><button type="button" className={styles.starter} onClick={() => startNew(title)}>{icons.plus}{title}</button></li>)}
        </ul>
      </div>
    </section>}
    {items && !empty && <>
      <div className={styles.tabs} role="tablist" aria-label="Goal status">
        {wishlistFilters.map(({ filter: tab, label }, index) => <button key={tab} id={`wishlist-filter-${tab}`} type="button" role="tab" className={styles.tab} aria-selected={filter === tab} aria-controls="wishlist-panel" tabIndex={filter === tab ? 0 : -1} onClick={() => selectTab(tab)} onKeyDown={(event) => tabKeyDown(event, index)}>
          <span>{label}</span> <span className={styles.tabCount}>{items.filter((item) => wishlistMatchesFilter(item, tab)).length}</span>
        </button>)}
      </div>
      <section className={`leaf ${styles.list}`} id="wishlist-panel" role="tabpanel" tabIndex={0} aria-labelledby={`wishlist-filter-${filter}`}>
        <div className={styles.listTop}>
          <p className={styles.count}>{wishlistCountLine(filter, shown.length, shown.filter((item) => item.state === "overdue").length)}</p>
          <p role="status" className={styles.saved}>{saveState === "saving" ? "Saving…" : saveState === "saved" ? <>{icons.check}Saved</> : ""}</p>
        </div>
        {shown.length ? <ul className={styles.rows}>
          {shown.map((item) => <li key={item.id}>
            <WishlistRow item={item} today={today} progress={drafts.get(item.id) ?? item.progress} showGlyph={filter === "all"} open={openId === item.id} busy={pending.has(`${item.id}:state`)} actions={{
              onToggle: () => setOpenId((current) => current === item.id ? null : item.id),
              onProgress: (value) => changeProgress(item, value),
              onOpenExact: () => { focusAfterRender.current = `wishlist-exact-${item.id}`; setOpenId(item.id); },
              onComplete: () => void changeState(item, { completedAt: new Date().toISOString(), droppedAt: null }, "Moved to Done"),
              onSetAside: () => void changeState(item, { completedAt: null, droppedAt: new Date().toISOString() }, "Paused"),
              onBringBack: () => void changeState(item, { completedAt: null, droppedAt: null }, "Back in Working on"),
              onEdit: () => openEditor(item),
              onExtend: () => openEditor(item, "endsOn")
            }} />
          </li>)}
        </ul> : <p className={styles.empty}>{wishlistEmptyText(filter)}</p>}
      </section>
      {filter === "active" && <p className={styles.footnote}>Done and paused goals are under their own tabs, ready to resume.</p>}
    </>}
    <div role="status" aria-live="polite">
      {undo && <div className={`toast ${styles.toast}`} onFocus={() => setUndoHeld(true)} onBlur={(event) => { if (!event.currentTarget.contains(event.relatedTarget)) setUndoHeld(false); }} onMouseEnter={() => setUndoHeld(true)} onMouseLeave={() => setUndoHeld(false)} onKeyDown={(event) => { if (event.key === "Escape") { setUndo(null); setUndoHeld(false); } }}>
        <span>{undo.message}</span>
        <button id="wishlist-undo" type="button" onClick={() => void undoChange()}>Undo<span className="visually-hidden"> for {undo.item.title}</span></button>
      </div>}
    </div>
    {editing && <WishlistDialog key={editing === "new" ? `new:${newTitle}` : editing.id} item={editing === "new" ? null : editing} initialTitle={newTitle} focusField={editing === "new" ? "title" : editField} writeItem={writeItem} onClose={() => setEditing(null)} onSaved={(saved) => {
      focusAfterRender.current = `wishlist-item-${saved.id}`;
      if (!wishlistMatchesFilter(saved, filter)) setFilter("all");
      setItems((current) => wishlistUpsert(current ?? [], saved));
      void refresh(`wishlist-item-${saved.id}`);
    }} onDelete={(item) => { setEditing(null); setDeleting(item); }} />}
    {deleting && <ConfirmDialog title="Delete this goal?" description={`${deleting.title} is deleted. This cannot be undone.`} confirmLabel="Delete goal" onClose={() => setDeleting(null)} onConfirm={async () => {
      await api<null>(`/api/wishlist/${deleting.id}`, { method: "DELETE" });
      focusAfterRender.current = `wishlist-filter-${filter}`;
      setItems((current) => current ? wishlistRemove(current, deleting.id) : []);
      await refresh(`wishlist-filter-${filter}`);
    }} />}
  </div>;
}
