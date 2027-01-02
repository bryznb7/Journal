"use client";

import Link from "next/link";
import { memo, useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore, type KeyboardEvent, type PointerEventHandler, type ReactNode } from "react";
import { flushSync } from "react-dom";
import { markdownToPlain } from "../../lib/markdown";
import { thoughtLabel } from "../../lib/search";
import type { Thought, ThoughtType } from "../../lib/types";
import { createMountedDays, mountedFirst, rowGaps, splitDays, unitsNear, visit, type DayUnit } from "./thought-window";
import { groupByDay, rowText, thoughtsHref, thoughtTags, type ThoughtFilters } from "./thought-view";
import { TypeDot } from "./type-dot";
import styles from "./thought-list.module.css";

export type LinkGuard = { onPointerDown: PointerEventHandler; onPointerUp: PointerEventHandler; onPointerCancel: PointerEventHandler; onClick(): void };

const ThoughtRow = memo(function ThoughtRow({ thought, types, selected, filters, linkGuard }: { thought: Thought; types: ThoughtType[]; selected: boolean; filters: ThoughtFilters; linkGuard: LinkGuard }) {
  const tags = thoughtTags(thought);
  const shownTags = tags.slice(0, 2);
  const preview = thought.title ? rowText(thought.content, shownTags) : "";
  return <li>
    <Link href={thoughtsHref(`/thoughts/${thought.id}`, filters)} data-thought-row={thought.id} className={`${styles.row} ${selected ? styles.selected : ""}`} aria-current={selected ? "true" : undefined} aria-keyshortcuts="ArrowUp ArrowDown Enter" {...linkGuard}>
      <span className={styles.rowTop}>
        <TypeDot types={types} typeId={thought.typeId} className={styles.rowDot} />
        <span className={styles.rowTitle}>{rowText(thoughtLabel(thought), shownTags) || thoughtLabel(thought)}</span>
        <span className="visually-hidden">, {thought.typeName}</span>
        {shownTags.map((name) => <span key={name} className={styles.rowTag}>#{name}</span>)}
      </span>
      {preview && <span className={styles.rowPreview}>{markdownToPlain(preview)}</span>}
    </Link>
  </li>;
});

const rowOf = (list: HTMLElement, id: number) => list.querySelector<HTMLAnchorElement>(`a[data-thought-row="${id}"]`);
const scrollsItself = (list: HTMLElement) => window.getComputedStyle(list).overflowY !== "visible";

function keepInView(list: HTMLElement, id: number | null) {
  const row = id === null || !scrollsItself(list) ? null : rowOf(list, id);
  if (!row) return;
  const box = row.getBoundingClientRect();
  const frame = list.getBoundingClientRect();
  if (box.top < frame.top) list.scrollTop -= frame.top - box.top + 48;
  else if (box.bottom > frame.bottom) list.scrollTop += box.bottom - frame.bottom + 48;
}

function mountSteadily(list: HTMLElement, mount: () => void) {
  if ("overflowAnchor" in list.style) return mount();
  const frame = scrollsItself(list) ? list : null;
  const top = frame?.getBoundingClientRect().top ?? 0;
  const row = [...list.querySelectorAll("a[data-thought-row]")].find((candidate) => candidate.getBoundingClientRect().bottom > top);
  const before = row?.getBoundingClientRect().top ?? Infinity;
  flushSync(mount);
  const moved = before < window.innerHeight ? row!.getBoundingClientRect().top - before : 0;
  if (moved) (frame ?? window).scrollBy(0, moved);
}

export const ThoughtRows = memo(function ThoughtRows({ thoughts, types, today, selectedId, filters, linkGuard, children }: {
  thoughts: Thought[];
  types: ThoughtType[];
  today: string;
  selectedId: number | null;
  filters: ThoughtFilters;
  linkGuard: LinkGuard;
  children: ReactNode;
}) {
  const list = useRef<HTMLElement>(null);
  const [mounted] = useState(createMountedDays);
  const { days, all, heights } = useSyncExternalStore(mounted.subscribe, mounted.snapshot, mounted.snapshot);
  const units = useMemo(() => splitDays(groupByDay(thoughts, today)), [thoughts, today]);
  const pieces = useMemo(() => {
    const first = mountedFirst(units);
    return rowGaps(units, (unit, index) => all || index < first || days.has(unit.key) || unit.thoughts.some((thought) => thought.id === selectedId), heights);
  }, [all, days, heights, selectedId, units]);
  const filterKey = thoughtsHref("", filters);
  const current = useRef({ units, filterKey, selectedId });
  const selectedChange = thoughts.find((thought) => thought.id === selectedId)?.updatedAt;

  useLayoutEffect(() => { current.current = { units, filterKey, selectedId }; });

  useLayoutEffect(() => {
    const element = list.current!;
    const restore = () => {
      const view = visit.takeLeft(current.current.filterKey, element.clientWidth, !scrollsItself(element));
      if (view) mounted.restore(view.heights, unitsNear(current.current.units, view.heights, view.top, view.height), view.top);
    };
    restore();
    setTimeout(visit.onBack(restore), 0);
    return () => {
      if (!element.clientWidth) return;
      const page = !scrollsItself(element);
      visit.leave({
        filterKey: current.current.filterKey, width: element.clientWidth, inPage: page,
        top: page ? -element.getBoundingClientRect().top : element.scrollTop,
        height: page ? window.innerHeight : element.clientHeight,
        heights: mounted.measure(element)
      });
    };
  }, [mounted]);

  useLayoutEffect(() => {
    const element = list.current!;
    const top = mounted.takeTop();
    if (top === null) return;
    if (scrollsItself(element)) element.scrollTop = top;
    else window.scrollTo(0, window.scrollY + element.getBoundingClientRect().top + top);
    keepInView(element, current.current.selectedId);
  }, [heights, mounted]);

  useLayoutEffect(() => { keepInView(list.current!, selectedId); }, [selectedChange, selectedId]);

  useEffect(() => {
    const gaps = [...list.current!.querySelectorAll<HTMLElement>("[data-gap]")];
    if (!gaps.length) return;
    if (typeof IntersectionObserver === "undefined") { mounted.showAll(); return; }
    const observer = new IntersectionObserver((entries) => {
      const near = entries.filter((entry) => entry.isIntersecting).flatMap((entry) => (entry.target as HTMLElement).dataset.gap!.split(" "));
      if (near.length) mountSteadily(list.current!, () => mounted.add(near));
    }, { rootMargin: "800px 0px", scrollMargin: "800px 0px" } as IntersectionObserverInit);
    for (const gap of gaps) observer.observe(gap);
    return () => observer.disconnect();
  }, [mounted, pieces]);

  useEffect(() => {
    const showAll = () => flushSync(mounted.showAll);
    const find = (event: globalThis.KeyboardEvent) => {
      if (event.key === "F3" || (typeof event.key === "string" && event.key.toLowerCase() === "f" && (event.ctrlKey || event.metaKey) && !event.altKey && !event.shiftKey)) showAll();
    };
    window.addEventListener("beforeprint", showAll);
    document.addEventListener("keydown", find);
    return () => { window.removeEventListener("beforeprint", showAll); document.removeEventListener("keydown", find); };
  }, [mounted]);

  const moveFocus = (event: KeyboardEvent<HTMLElement>) => {
    if (event.key !== "ArrowDown" && event.key !== "ArrowUp") return;
    const from = (event.target as HTMLElement).dataset.thoughtRow;
    const index = from ? thoughts.findIndex((thought) => String(thought.id) === from) : -1;
    const next = index < 0 ? undefined : thoughts[index + (event.key === "ArrowDown" ? 1 : -1)];
    if (!next) return;
    event.preventDefault();
    const unit = units.find((candidate) => candidate.thoughts.includes(next))!;
    if (!rowOf(event.currentTarget, next.id)) flushSync(() => mounted.add([unit.key]));
    rowOf(event.currentTarget, next.id)?.focus();
  };

  const day = (unit: DayUnit) => <section key={unit.key} data-day={unit.key} className={unit.heading ? styles.day : undefined} aria-labelledby={`thought-day-${unit.date}`}>
    {unit.heading && <h3 id={`thought-day-${unit.date}`} className={styles.dayHeading}><time dateTime={unit.date}>{unit.heading}</time></h3>}
    <ul className={`${styles.rows} ${unit.heading ? "" : styles.moreRows}`}>
      {unit.thoughts.map((thought) => <ThoughtRow key={thought.id} thought={thought} types={types} selected={thought.id === selectedId} filters={filters} linkGuard={linkGuard} />)}
    </ul>
  </section>;

  return <section ref={list} className={styles.rowsScroll} aria-labelledby="thought-list-title" onKeyDown={moveFocus}>
    <h2 id="thought-list-title" className="visually-hidden">All thoughts</h2>
    {pieces.map((piece) => "gap" in piece ? <div key={`gap-${piece.gap[0]}`} data-gap={piece.gap.join(" ")} style={{ height: piece.height }}><p className="visually-hidden">{`${piece.rows} more ${piece.rows === 1 ? "thought" : "thoughts"}`}</p></div> : day(piece))}
    {children}
  </section>;
});
