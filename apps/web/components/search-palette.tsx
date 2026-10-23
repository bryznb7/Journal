"use client";

import { useRouter } from "next/navigation";
import { Fragment, useEffect, useRef, useState, type KeyboardEvent, type ReactNode } from "react";
import { useDaybook } from "./app-shell";
import { icons, sectionIcon } from "./icons";
import { localDateString } from "../lib/dates";
import { highlightRange, searchPaletteGroups, type PaletteItem } from "../lib/search";
import type { SearchResult } from "../lib/types";

function marked(text: string, query: string): ReactNode {
  const range = highlightRange(text, query);
  if (!range) return text;
  return <>{text.slice(0, range[0])}<mark>{text.slice(range[0], range[1])}</mark>{text.slice(range[1])}</>;
}

function itemIcon(item: PaletteItem, dark: boolean): ReactNode {
  if (item.action === "theme") return dark ? icons.sun : icons.moon;
  if (item.group === "Actions" || item.group === "Go to" || item.group === "Recent entries" || item.section) return sectionIcon(item.section ?? "home");
  return icons.search;
}

export function SearchPalette({ open, dark, onClose, onToggleTheme }: { open: boolean; dark: boolean; onClose(): void; onToggleTheme(): void }) {
  const { api, todayWritten } = useDaybook();
  const router = useRouter();
  const input = useRef<HTMLInputElement>(null);
  const opener = useRef<HTMLElement | null>(null);
  const [query, setQuery] = useState("");
  const [found, setFound] = useState<{ query: string; results: SearchResult } | null>(null);
  const [failed, setFailed] = useState(false);
  const [retry, setRetry] = useState(0);
  const [recent, setRecent] = useState<string[]>([]);
  const [active, setActive] = useState(0);
  const trimmed = query.trim();

  // The input autofocuses before effects run, so remember the last focused element while the window is closed.
  useEffect(() => {
    if (open) return;
    const remember = (event: FocusEvent) => { if (event.target instanceof HTMLElement && !event.target.closest(".palette")) opener.current = event.target; };
    document.addEventListener("focusin", remember);
    return () => document.removeEventListener("focusin", remember);
  }, [open]);

  useEffect(() => {
    if (!open) return;
    setQuery("");
    setFound(null);
    setFailed(false);
    setActive(0);
    const controller = new AbortController();
    const now = new Date();
    const months = [0, 1].map((back) => {
      const date = new Date(now.getFullYear(), now.getMonth() - back, 1);
      return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}`;
    });
    Promise.all(months.map((month) => api<string[]>(`/api/journal/month/${month}`, { signal: controller.signal })))
      .then((lists) => setRecent(lists.flat().filter((date) => date <= localDateString()).sort().reverse()))
      .catch(() => {});
    return () => {
      controller.abort();
      opener.current?.focus();
    };
  }, [api, open]);

  useEffect(() => {
    if (!open || !trimmed) { setFailed(false); return; }
    const controller = new AbortController();
    setFailed(false);
    // Each keystroke aborts the previous request, so a slow response can never replace a newer one.
    const timer = setTimeout(() => {
      api<SearchResult>(`/api/search?q=${encodeURIComponent(trimmed)}`, { signal: controller.signal })
        .then((results) => { if (!controller.signal.aborted) setFound({ query: trimmed, results }); })
        .catch((cause: Error) => { if (!controller.signal.aborted && cause.name !== "AbortError") setFailed(true); });
    }, 200);
    return () => { clearTimeout(timer); controller.abort(); };
  }, [api, open, trimmed, retry]);

  const items = searchPaletteGroups(query, found?.query === trimmed ? found.results : null, recent, { todayWritten, dark, today: localDateString() });
  const current = items[Math.min(active, items.length - 1)];

  const choose = (item: PaletteItem) => {
    onClose();
    if (item.action === "theme") onToggleTheme();
    else if (item.href) router.push(item.href);
  };

  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.key === "Escape") { event.preventDefault(); onClose(); }
    else if (event.key === "Tab") event.preventDefault();
    else if (event.key === "ArrowDown") { event.preventDefault(); setActive((index) => Math.min(index + 1, items.length - 1)); }
    else if (event.key === "ArrowUp") { event.preventDefault(); setActive((index) => Math.max(index - 1, 0)); }
    else if (event.key === "Enter" && current) { event.preventDefault(); choose(current); }
  };

  if (!open) return null;
  return (
    <div className="palette-scrim" onMouseDown={(event) => { if (event.target === event.currentTarget) onClose(); }} onKeyDown={onKeyDown}>
      <div className="palette" role="dialog" aria-modal="true" aria-label="Search">
        <div className="palette-input">
          {icons.search}
          <input
            ref={input}
            autoFocus
            role="combobox"
            aria-label="Search your Daybook"
            aria-expanded="true"
            aria-controls="palette-results"
            aria-activedescendant={current ? `palette-${current.id}` : undefined}
            autoComplete="off"
            maxLength={200}
            placeholder="Search entries, thoughts and goals, or type a command"
            value={query}
            onChange={(event) => { setQuery(event.target.value); setActive(0); }}
          />
          <kbd>Esc</kbd>
        </div>
        {failed && (
          <p className="palette-error" role="alert">Search is unavailable. Try again. <button type="button" onClick={() => setRetry((count) => count + 1)}>Retry</button></p>
        )}
        <ul id="palette-results" role="listbox" aria-label="Results" className="palette-results">
          {items.map((item, index) => (
            <Fragment key={item.id}>
              {(index === 0 || items[index - 1].group !== item.group) && <li role="presentation" className="palette-group">{item.group}</li>}
              <li
                role="option"
                id={`palette-${item.id}`}
                aria-selected={item === current}
                className={`palette-result${item.section ? ` s-${item.section}` : ""}`}
                onMouseMove={() => setActive(index)}
                onClick={() => choose(item)}
              >
                <span className="palette-mark">{itemIcon(item, dark)}</span>
                <span className="palette-text">
                  <strong>{marked(item.title, trimmed)}</strong>
                  {item.detail && <small>{marked(item.detail, trimmed)}</small>}
                </span>
                {item === current && <kbd>Enter</kbd>}
              </li>
            </Fragment>
          ))}
          {!items.length && trimmed && found?.query === trimmed && <li className="palette-empty" role="presentation">No matches for &ldquo;{trimmed}&rdquo;.</li>}
          {!items.length && trimmed && found?.query !== trimmed && !failed && <li className="palette-empty" role="presentation">Searching…</li>}
        </ul>
        <p className="palette-foot"><span><kbd>↑</kbd><kbd>↓</kbd> to move</span><span><kbd>Enter</kbd> to open</span><span><kbd>Esc</kbd> to close</span></p>
      </div>
    </div>
  );
}
