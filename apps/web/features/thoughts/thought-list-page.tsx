"use client";

import Link from "next/link";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useEffect, useLayoutEffect, useMemo, useState, useSyncExternalStore, type FormEvent, type ReactNode } from "react";
import { thoughtMatches } from "../../lib/local-search";
import { useNowment } from "../../components/app-shell";
import { icons } from "../../components/icons";
import { PageHead } from "../../components/page-head";
import { useResetOn } from "../../components/use-reset-on";
import { thoughtDeletes } from "../../lib/thoughts";
import type { Thought, ThoughtType } from "../../lib/types";
import { openedThoughts } from "./opened-thoughts";
import { captureInputId, QuickCapture } from "./quick-capture";
import { ThoughtFilterMenu } from "./thought-filters";
import { ThoughtTypesDialog } from "./thought-types-dialog";
import { ThoughtRows } from "./thought-rows";
import { countLine, endLine, filterCounts, newestTypeId, thoughtsHref, thoughtTags, type ThoughtFilters } from "./thought-view";
import { visit } from "./thought-window";
import styles from "./thought-list.module.css";

export function createThoughtFilterNavigation(
  navigate: (query: string, typeId: string) => void,
  schedule: (callback: () => void) => number = (callback) => window.setTimeout(callback, 0),
  clear: (timer: number) => void = (timer) => window.clearTimeout(timer)
) {
  let pending: number | undefined;
  let openingLink = false;
  const cancel = () => { if (pending !== undefined) clear(pending); pending = undefined; };
  return {
    blurSearch(query: string, typeId: string, currentQuery: string) {
      if (openingLink || query === currentQuery) return;
      cancel();
      pending = schedule(() => { pending = undefined; navigate(query, typeId); });
    },
    apply(query: string, typeId: string) { cancel(); navigate(query, typeId); },
    prepareLink() { openingLink = true; cancel(); setTimeout(() => { openingLink = false; }, 0); },
    activateLink() { openingLink = false; cancel(); },
    cancel
  };
}

function useThoughtFilters(): ThoughtFilters {
  const searchParams = useSearchParams();
  const q = searchParams.get("q") ?? "", typeId = searchParams.get("typeId") ?? "", tag = searchParams.get("tag") ?? "";
  return useMemo(() => ({ q, typeId, tag }), [q, typeId, tag]);
}

function ThoughtDeleteToast() {
  const router = useRouter();
  const state = useSyncExternalStore(thoughtDeletes.subscribe, thoughtDeletes.snapshot, thoughtDeletes.snapshot);
  if (state.pending === null || !state.undoable) return null;
  return <div className="toast" role="status">
    Thought deleted.
    <button type="button" onClick={() => { const id = thoughtDeletes.undo(); if (id !== null) router.push(`/thoughts/${id}`); }}>Undo</button>
  </div>;
}

const isTyping = (target: EventTarget | null) => target instanceof HTMLElement && (target.isContentEditable || ["INPUT", "TEXTAREA", "SELECT"].includes(target.tagName));

type ThoughtScreenEditor =(props: { types: ThoughtType[]; typesVersion: number; filters: ThoughtFilters; onSaved(thought: Thought): void }) => ReactNode;

export function ThoughtsScreen({ selectedId, editor }: { selectedId: number | null; editor?: ThoughtScreenEditor }) {
  const capture = !editor;
  const { api, today } = useNowment();
  const router = useRouter();
  const pathname = usePathname();
  const filters = useThoughtFilters();
  const { q: query, typeId, tag } = filters;
  const [search, setSearch] = useState(query);
  const opened = useMemo(() => openedThoughts(api), [api]);
  const { types, thoughts: all } = useSyncExternalStore(opened.subscribe, opened.snapshot, opened.snapshot);
  const [error, setError] = useState("");
  const [revision, setRevision] = useState(0);
  const [typesVersion, setTypesVersion] = useState(0);
  const deletes = useSyncExternalStore(thoughtDeletes.subscribe, thoughtDeletes.snapshot, thoughtDeletes.snapshot);
  const navigation = useMemo(() => createThoughtFilterNavigation((nextQuery, nextType) => {
    const current = new URLSearchParams(window.location.search);
    const href = thoughtsHref(window.location.pathname, { q: nextQuery, typeId: nextType, tag: current.get("tag") ?? "" });
    if (`${window.location.pathname}${window.location.search}` !== href) router.replace(href, { scroll: false });
  }), [router]);
  const linkGuard = useMemo(() => ({ onPointerDown: navigation.prepareLink, onPointerUp: navigation.activateLink, onPointerCancel: navigation.activateLink, onClick: navigation.activateLink }), [navigation]);

  useResetOn([query], () => setSearch(query));
  useEffect(() => () => navigation.cancel(), [navigation]);
  useLayoutEffect(() => visit.enter(), []);
  useResetOn([opened, query, typeId, revision], () => setError(""));
  useEffect(() => {
    const controller = new AbortController();
    opened.refresh(controller.signal).catch((cause: Error) => {
      if (!controller.signal.aborted && cause.name !== "AbortError") setError(cause.message || "Unable to load thoughts.");
    });
    return () => controller.abort();
  }, [opened, query, typeId, revision]);

  useEffect(() => {
    const focusCapture = (event: globalThis.KeyboardEvent) => {
      if (typeof event.key !== "string" || event.key.toLowerCase() !== "n" || event.ctrlKey || event.metaKey || event.altKey || event.defaultPrevented || isTyping(event.target)) return;
      if (document.querySelector("dialog[open]")) return;
      const input = document.getElementById(captureInputId);
      if (!input || input.offsetParent === null) return;
      event.preventDefault();
      input.focus();
    };
    document.addEventListener("keydown", focusCapture);
    return () => document.removeEventListener("keydown", focusCapture);
  }, []);

  const { visibleAll, shown } = useMemo(() => {
    const visible = (thought: Thought) => thought.id !== deletes.pending && !deletes.deleted.includes(thought.id);
    const matching = all?.filter((thought) => visible(thought) && thoughtMatches(thought, query)) ?? null;
    return {
      visibleAll: matching,
      shown: matching?.filter((thought) => (!typeId || String(thought.typeId) === typeId) && (!tag || thoughtTags(thought).includes(tag))) ?? null
    };
  }, [all, deletes, query, tag, typeId]);
  const counts = useMemo(() => filterCounts(visibleAll ?? []), [visibleAll]);
  const filtered = Boolean(query || typeId || tag);
  const firstRun = !editor && shown !== null && visibleAll !== null && visibleAll.length === 0 && !filtered;
  const activeType = types.find((type) => String(type.id) === typeId);
  const submitSearch = (event: FormEvent) => { event.preventDefault(); navigation.apply(search, typeId); };
  const setTag = (next: string) => {
    navigation.cancel();
    const href = thoughtsHref(pathname, { q: search, typeId, tag: next });
    router.replace(href, { scroll: false });
  };
  const captureLeaf = capture && <QuickCapture types={types} defaultTypeId={newestTypeId(visibleAll ?? [], types)} firstRun={firstRun} onSaved={opened.saved} />;
  const listFoot = useMemo(() => shown?.length
    ? <p className={styles.listEnd}>{endLine(shown.length)}</p>
    : <div className={styles.empty}>
        <p>{filtered ? `Nothing here matches${query ? ` “${query}”` : " these filters"}. Try fewer words, or clear the filters.` : "Nothing kept yet."}</p>
        {filtered && <Link className="secondary button-link" href={pathname} {...linkGuard}>Clear filters</Link>}
      </div>, [filtered, linkGuard, pathname, query, shown]);
  const editorNode = editor?.({ types, typesVersion, filters, onSaved: opened.saved });

  return <div className={`${styles.screen} ${editor ? styles.hasEditor : ""}`} data-section="thoughts">
    <div className={styles.head}>
      <PageHead section="thoughts" title="Thoughts" sub="Ideas, questions and things you are grateful for">
        {selectedId !== null && <Link className="secondary button-link" href={thoughtsHref("/thoughts/new", filters)} {...linkGuard}>{icons.plus}New thought</Link>}
        <ThoughtTypesDialog types={types} onTypesChange={opened.setTypes} onClosed={() => { setTypesVersion((value) => value + 1); setRevision((value) => value + 1); }} />
      </PageHead>
    </div>
    {error && <div role="alert" className={styles.alert}><p>{error}</p><button type="button" className="secondary" onClick={() => setRevision((value) => value + 1)}>Retry thoughts</button></div>}
    {!shown && !error && <p role="status" className={styles.loading}>Loading thoughts…</p>}
    {firstRun ? <div className={styles.firstRun}>
      <div className={`leaf leaf-perforated ${styles.firstLeaf}`}>{captureLeaf}</div>
      <p className={styles.firstNote}>Search, type filters and tags appear here once you have kept a few.</p>
    </div> : <div className={styles.panes}>
      {captureLeaf && <div className={`leaf leaf-perforated ${styles.captureLeaf}`}>{captureLeaf}</div>}
      {shown && (visibleAll?.length || filtered || capture) ? <div className={`panel ${styles.listPane}`}>
        <div className={styles.paneTop}>
          <form role="search" className={styles.search} onSubmit={submitSearch}>
            <label className="visually-hidden" htmlFor="thought-search">Search titles, text and tags</label>
            {icons.search}
            <input id="thought-search" type="search" placeholder="Search titles, text and tags" autoComplete="off" value={search}
              onChange={(event) => setSearch(event.target.value)} onBlur={() => navigation.blurSearch(search, typeId, query)} />
          </form>
          <div className={styles.listBar}>
            <ThoughtFilterMenu types={types} counts={counts} total={visibleAll?.length ?? 0} typeId={typeId} tag={tag}
              onType={(next) => navigation.apply(search, next)} onTag={setTag} />
            <p className={styles.countLine}>{countLine(shown.length, filters, activeType)}</p>
          </div>
        </div>
        <ThoughtRows thoughts={shown} types={types} today={today} selectedId={selectedId} filters={filters} linkGuard={linkGuard}>{listFoot}</ThoughtRows>
      </div> : null}
      {editorNode ?? (!capture && shown && visibleAll?.length ? <div className={`panel ${styles.placeholder}`}><p>Choose a thought to read and edit it here, or press <kbd>N</kbd> to jot a new one.</p></div> : null)}
    </div>}
    <ThoughtDeleteToast />
  </div>;
}

export function ThoughtListPage() {
  return <ThoughtsScreen selectedId={null} />;
}
