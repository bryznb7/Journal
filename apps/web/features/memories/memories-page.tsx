"use client";

import Link from "next/link";
import { useCallback, useEffect, useRef, useState } from "react";
import { useDaybook } from "../../components/app-shell";
import { PageHead } from "../../components/page-head";
import { appendMemoryPage, memoryDayLabel, memoryHref, memoryRequestPath, yearsAgoLabel } from "../../lib/memories";
import { thoughtLabel } from "../../lib/search";
import type { MemoryItem, MemoryPage } from "../../lib/types";
import { markdownToPlain } from "../../lib/markdown";

export function MemoriesPage() {
  const { api, setStatus, today } = useDaybook();
  const [items, setItems] = useState<MemoryItem[]>([]);
  const [cursor, setCursor] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [loaded, setLoaded] = useState(false);
  const [error, setError] = useState("");
  const [open, setOpen] = useState<Set<number>>(() => new Set());
  const timeZone = useRef<string | null>(null);
  const request = useRef<AbortController | null>(null);
  const currentItems = useRef<MemoryItem[]>([]);
  const pendingFocus = useRef<{ kind: "day" | "item"; index: number } | null>(null);
  const timeline = useRef<HTMLDivElement>(null);

  const load = useCallback(async (after: string | null, fromLoadButton: boolean) => {
    if (request.current) return;
    const controller = new AbortController();
    request.current = controller;
    timeZone.current ??= Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC";
    setLoading(true);
    setError("");
    try {
      const page = await api<MemoryPage>(memoryRequestPath(timeZone.current, after), { signal: controller.signal });
      if (controller.signal.aborted) return;
      const appended = appendMemoryPage(currentItems.current, page.items);
      currentItems.current = appended.items;
      pendingFocus.current = fromLoadButton ? appended.firstNewFocus : null;
      setItems(appended.items);
      setCursor(page.nextCursor);
      setLoaded(true);
    } catch (cause) {
      if (!controller.signal.aborted && (cause as Error).name !== "AbortError") {
        setError((cause as Error).message || "Unable to load memories.");
        setStatus("Unable to load memories.", "error");
      }
    } finally {
      if (!controller.signal.aborted) { request.current = null; setLoading(false); }
    }
  }, [api, setStatus]);

  useEffect(() => {
    void load(null, false);
    return () => { request.current?.abort(); request.current = null; };
  }, [load]);

  useEffect(() => {
    const focus = pendingFocus.current;
    if (!focus) return;
    timeline.current?.querySelector<HTMLElement>(`#memory-${focus.kind}-${focus.index}`)?.focus();
    pendingFocus.current = null;
  }, [items]);

  const groups = appendMemoryPage([], items).groups;
  let itemIndex = 0;

  return <>
    <PageHead section="memories" title="Memories" sub="Your days and thoughts, kept together." />
    <div ref={timeline} className="timeline" aria-busy={loading}>
      {groups.map(({ day, items: dayItems }) => {
        const start = itemIndex;
        return <section key={start} className="timeline-day" aria-labelledby={`memory-day-${start}`}>
          <span className="when">{today ? yearsAgoLabel(day, today) : ""}</span>
          <div className="timeline-body">
            <h2 id={`memory-day-${start}`} className="memory-day-title" tabIndex={-1}>{memoryDayLabel(day)}</h2>
            {dayItems.map((item) => {
              const index = itemIndex++;
              const expanded = open.has(index);
              return <div key={index} className={`memory memory-${item.kind}`}>
                <button id={`memory-item-${index}`} type="button" className="memory-toggle" aria-expanded={expanded} onClick={() => setOpen((current) => { const next = new Set(current); if (!next.delete(index)) next.add(index); return next; })}>
                  <span className="memory-kind">{item.kind === "journal" ? "Journal" : item.typeName}</span>
                  {/* An untitled thought's label is its first line, which the text below already shows. */}
                  {(item.kind === "journal" || item.title) && <strong>{item.kind === "journal" ? `${item.wordCount} ${item.wordCount === 1 ? "word" : "words"}` : thoughtLabel({ title: item.title, content: item.excerpt })}</strong>}
                  <span className={expanded ? "memory-text is-open" : "memory-text"}>{markdownToPlain(item.excerpt)}</span>
                  {item.kind === "thought" && <time dateTime={item.createdAt}>{new Date(item.createdAt).toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" })}</time>}
                </button>
                {expanded && <Link className="link" href={memoryHref(item)}>{item.kind === "journal" ? "Open this day in the journal" : "Open this thought"}</Link>}
              </div>;
            })}
          </div>
        </section>;
      })}
      {loaded && !items.length && !error && today && <section className="card memories-empty">
        <h2>Your memories will gather here.</h2>
        <p>Write about today or capture a thought to begin.</p>
        <Link className="button-link" href={`/journal/${today}`}>Write today</Link> <Link className="button-link" href="/thoughts/new">Capture a thought</Link>
      </section>}
    </div>
    <div className="memories-controls">
      {error && <p className="memories-error" role="alert">{error}</p>}
      {(!loaded || cursor) && <button type="button" disabled={loading} onClick={() => void load(cursor, loaded && !error)}>
        {loading ? "Loading older memories…" : error ? "Retry" : "Load older memories"}
      </button>}
    </div>
  </>;
}
