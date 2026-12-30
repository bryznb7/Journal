"use client";

import Link from "next/link";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useCallback, useEffect, useMemo, useState, useSyncExternalStore, type FormEvent, type KeyboardEvent, type ReactNode } from "react";
import { thoughtMatches } from "../../lib/local-search";
import { useNowment } from "../../components/app-shell";
import { icons } from "../../components/icons";
import { PageHead } from "../../components/page-head";
import { useResetOn } from "../../components/use-reset-on";
import { markdownToPlain } from "../../lib/markdown";
import { thoughtLabel } from "../../lib/search";
import { thoughtDeletes } from "../../lib/thoughts";
import type { Thought, ThoughtType } from "../../lib/types";
import { captureInputId, QuickCapture } from "./quick-capture";
import { ThoughtFilterMenu } from "./thought-filters";
import { ThoughtTypesDialog } from "./thought-types-dialog";
import { countLine, endLine, filterCounts, groupByDay, newestTypeId, rowText, thoughtsHref, thoughtTags, upsertThought, type ThoughtFilters } from "./thought-view";
import { TypeDot } from "./type-dot";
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
  return { q: searchParams.get("q") ?? "", typeId: searchParams.get("typeId") ?? "", tag: searchParams.get("tag") ?? "" };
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
  const [types, setTypes] = useState<ThoughtType[]>([]);
  const [thoughts, setThoughts] = useState<Thought[] | null>(null);
  const [all, setAll] = useState<Thought[] | null>(null);
  const [error, setError] = useState("");
  const [revision, setRevision] = useState(0);
  const [loadedKey, setLoadedKey] = useState<string | null>(null);
  const [refresh, setRefresh] = useState(0);
  const [typesVersion, setTypesVersion] = useState(0);
  const deletes = useSyncExternalStore(thoughtDeletes.subscribe, thoughtDeletes.snapshot, thoughtDeletes.snapshot);
  const navigation = useMemo(() => createThoughtFilterNavigation((nextQuery, nextType) => {
    const current = new URLSearchParams(window.location.search);
    const href = thoughtsHref(window.location.pathname, { q: nextQuery, typeId: nextType, tag: current.get("tag") ?? "" });
    if (`${window.location.pathname}${window.location.search}` !== href) router.replace(href, { scroll: false });
  }), [router]);
  const linkGuard = { onPointerDown: navigation.prepareLink, onPointerUp: navigation.activateLink, onPointerCancel: navigation.activateLink, onClick: navigation.activateLink };

  useResetOn([query], () => setSearch(query));
  useEffect(() => () => navigation.cancel(), [navigation]);
  useResetOn([api], () => { setError(""); setThoughts(null); setAll(null); });
  useResetOn([query, typeId, revision], () => setError(""));
  const listKey = `${query}\n${typeId}\n${revision}`;
  useEffect(() => {
    const key = `${query}\n${typeId}\n${revision}`;
    const controller = new AbortController();
    const everything = "/api/thoughts";
    const listed = typeId ? `/api/thoughts?${new URLSearchParams({ typeId })}` : everything;
    const matching = (list: Thought[]) => list.filter((thought) => thoughtMatches(thought, query));
    Promise.all([
      api<ThoughtType[]>("/api/thought-types", { signal: controller.signal }),
      api<Thought[]>(listed, { signal: controller.signal }),
      typeId ? api<Thought[]>(everything, { signal: controller.signal }) : null
    ]).then(([loadedTypes, loadedThoughts, loadedAll]) => {
      if (controller.signal.aborted) return;
      setTypes(loadedTypes);
      setThoughts(matching(loadedThoughts));
      setAll(matching(loadedAll ?? loadedThoughts));
      setLoadedKey(key);
    }).catch((cause: Error) => {
      if (!controller.signal.aborted && cause.name !== "AbortError") setError(cause.message || "Unable to load thoughts.");
    });
    return () => controller.abort();
  }, [api, query, typeId, revision, refresh]);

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

  const onSaved = useCallback((saved: Thought) => {
    setThoughts((current) => current && current.some((thought) => thought.id === saved.id) ? upsertThought(current, saved) : current);
    setAll((current) => current && current.some((thought) => thought.id === saved.id) ? upsertThought(current, saved) : current);
  }, []);
  const onCaptured = (saved: Thought) => {
    const matches = !query && (!typeId || String(saved.typeId) === typeId) && (!tag || thoughtTags(saved).includes(tag));
    setAll((current) => current ? upsertThought(current, saved) : current);
    if (matches) setThoughts((current) => current ? upsertThought(current, saved) : current);
    else setRefresh((value) => value + 1);
  };

  const hidden = (thought: Thought) => thought.id === deletes.pending || deletes.deleted.includes(thought.id);
  const visibleAll = all?.filter((thought) => !hidden(thought)) ?? null;
  const shown = thoughts?.filter((thought) => !hidden(thought) && (!tag || thoughtTags(thought).includes(tag))) ?? null;
  const counts = filterCounts(visibleAll ?? []);
  const filtered = Boolean(query || typeId || tag);
  const firstRun = !editor && shown !== null && visibleAll !== null && visibleAll.length === 0 && !filtered;
  const activeType = types.find((type) => String(type.id) === typeId);
  const submitSearch = (event: FormEvent) => { event.preventDefault(); navigation.apply(search, typeId); };
  const setTag = (next: string) => {
    navigation.cancel();
    const href = thoughtsHref(pathname, { q: search, typeId, tag: next });
    router.replace(href, { scroll: false });
  };
  const rowHref = (id: number) => thoughtsHref(`/thoughts/${id}`, filters);
  const moveFocus = (event: KeyboardEvent<HTMLElement>) => {
    if (event.key !== "ArrowDown" && event.key !== "ArrowUp") return;
    const rows = [...event.currentTarget.querySelectorAll<HTMLAnchorElement>("a[data-thought-row]")];
    const index = rows.indexOf(event.target as HTMLAnchorElement);
    if (index < 0) return;
    const next = rows[index + (event.key === "ArrowDown" ? 1 : -1)];
    if (!next) return;
    event.preventDefault();
    next.focus();
  };
  const captureLeaf = capture && <QuickCapture types={types} defaultTypeId={newestTypeId(visibleAll ?? [], types)} firstRun={firstRun} onSaved={onCaptured} />;
  const editorNode = editor?.({ types, typesVersion, filters, onSaved });

  return <div className={`${styles.screen} ${editor ? styles.hasEditor : ""}`} data-section="thoughts">
    <div className={styles.head}>
      <PageHead section="thoughts" title="Thoughts" sub="Ideas, questions and things you are grateful for">
        {selectedId !== null && <Link className="secondary button-link" href={thoughtsHref("/thoughts/new", filters)} {...linkGuard}>{icons.plus}New thought</Link>}
        <ThoughtTypesDialog types={types} onTypesChange={setTypes} onClosed={() => { setTypesVersion((value) => value + 1); setRevision((value) => value + 1); }} />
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
        <section className={styles.rowsScroll} aria-labelledby="thought-list-title" aria-busy={loadedKey !== listKey || undefined} onKeyDown={moveFocus}>
          <h2 id="thought-list-title" className="visually-hidden">All thoughts</h2>
          {groupByDay(shown, today).map((group) => <section key={group.date} className={styles.day} aria-labelledby={`thought-day-${group.date}`}>
            <h3 id={`thought-day-${group.date}`} className={styles.dayHeading}><time dateTime={group.date}>{group.heading}</time></h3>
            <ul className={styles.rows}>
              {group.thoughts.map((thought) => {
                const selected = thought.id === selectedId;
                const tags = thoughtTags(thought);
                const shownTags = tags.slice(0, 2);
                const preview = thought.title ? rowText(thought.content, shownTags) : "";
                return <li key={thought.id}>
                  <Link href={rowHref(thought.id)} data-thought-row="" className={`${styles.row} ${selected ? styles.selected : ""}`} aria-current={selected ? "true" : undefined} aria-keyshortcuts="ArrowUp ArrowDown Enter" {...linkGuard}>
                    <span className={styles.rowTop}>
                      <TypeDot types={types} typeId={thought.typeId} className={styles.rowDot} />
                      <span className={styles.rowTitle}>{rowText(thoughtLabel(thought), shownTags) || thoughtLabel(thought)}</span>
                      <span className="visually-hidden">, {thought.typeName}</span>
                      {shownTags.map((name) => <span key={name} className={styles.rowTag}>#{name}</span>)}
                    </span>
                    {preview && <span className={styles.rowPreview}>{markdownToPlain(preview)}</span>}
                  </Link>
                </li>;
              })}
            </ul>
          </section>)}
          {shown.length > 0
            ? <p className={styles.listEnd}>{endLine(shown.length)}</p>
            : <div className={styles.empty}>
                <p>{filtered ? `Nothing here matches${query ? ` “${query}”` : " these filters"}. Try fewer words, or clear the filters.` : "Nothing kept yet."}</p>
                {filtered && <Link className="secondary button-link" href={pathname} {...linkGuard}>Clear filters</Link>}
              </div>}
        </section>
      </div> : null}
      {editorNode ?? (!capture && shown && visibleAll?.length ? <div className={`panel ${styles.placeholder}`}><p>Choose a thought to read and edit it here, or press <kbd>N</kbd> to jot a new one.</p></div> : null)}
    </div>}
    <ThoughtDeleteToast />
  </div>;
}

export function ThoughtListPage() {
  return <ThoughtsScreen selectedId={null} />;
}
