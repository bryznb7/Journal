"use client";

import { useRouter } from "next/navigation";
import { useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent, type ReactNode } from "react";
import { useNowment } from "./app-shell";
import { icons, sectionIcon } from "./icons";
import { addDays } from "../lib/activity";
import { browserTimeZone } from "../lib/api";
import { localDateString } from "../lib/dates";
import { tagQuery } from "../lib/tags";
import { searchJournal } from "../lib/local-search";
import { highlightRange, searchPaletteGroups, searchSection, type PaletteItem } from "../lib/search";
import { loadJournal, loadSavedJournal, type PlainBackup } from "../lib/snapshot";
import { useResetOn } from "./use-reset-on";

function marked(text: string, query: string): ReactNode {
  const range = highlightRange(text, query);
  if (!range) return text;
  return <>{text.slice(0, range[0])}<mark>{text.slice(range[0], range[1])}</mark>{text.slice(range[1])}</>;
}

function inView(list: HTMLElement | null, option: HTMLElement | null): boolean {
  if (!list || !option) return false;
  const frame = list.getBoundingClientRect();
  const box = option.getBoundingClientRect();
  return box.bottom > frame.top && box.top < frame.bottom;
}

function itemIcon(item: PaletteItem, dark: boolean): ReactNode {
  if (item.action === "theme") return dark ? icons.sun : icons.moon;
  if (item.group === "Actions" || item.group === "Go to" || item.group === "Recent entries" || item.section) return sectionIcon(item.section ?? "home");
  return icons.search;
}

export function SearchPalette({ open, initialQuery, dark, onClose, onToggleTheme }: { open: boolean; initialQuery: string; dark: boolean; onClose(): void; onToggleTheme(): void }) {
  const { api, vault, todayWritten } = useNowment();
  const router = useRouter();
  const input = useRef<HTMLInputElement>(null);
  const opener = useRef<HTMLElement | null>(null);
  const dialog = useRef<HTMLDivElement>(null);
  const results = useRef<HTMLDivElement>(null);
  const keyMoved = useRef(false);
  const highlighted = useRef<string | null>(null);
  const [query, setQuery] = useState("");
  const [journal, setJournal] = useState<PlainBackup | null>(null);
  const [fresh, setFresh] = useState(false);
  const [section, setSection] = useState<NonNullable<PaletteItem["filter"]> | null>(null);
  const [range, setRange] = useState<"any" | "month" | "year">("any");
  const [failed, setFailed] = useState(false);
  const [retry, setRetry] = useState(0);
  const [recent, setRecent] = useState<string[]>([]);
  const [active, setActive] = useState<string | null>(null);
  const trimmed = query.trim();
  const tagged = tagQuery(trimmed) !== null;
  const activeSection = searchSection(trimmed, section);
  const today = localDateString();
  const from = range === "any" ? null : addDays(today, range === "month" ? -30 : -365);
  const timeZone = browserTimeZone() || "UTC";

  useEffect(() => {
    if (open) return;
    const remember = (event: FocusEvent) => { if (event.target instanceof HTMLElement && !event.target.closest(".palette")) opener.current = event.target; };
    document.addEventListener("focusin", remember);
    return () => document.removeEventListener("focusin", remember);
  }, [open]);

  useResetOn([api, initialQuery, open], () => {
    if (!open) return;
    setQuery(initialQuery);
    setSection(null);
    setRange("any");
    setFailed(false);
    setActive(null);
  });
  useEffect(() => {
    if (!open) return;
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
  }, [api, initialQuery, open]);

  const searching = open && trimmed !== "";
  useResetOn([vault], () => setJournal(null));
  useResetOn([vault, searching, retry], () => { setFailed(false); setFresh(false); });
  useEffect(() => {
    if (!searching) return;
    let live = true;
    void loadSavedJournal(vault).then((saved) => { if (live) setJournal((known) => known ?? saved); });
    loadJournal(vault)
      .then((loaded) => {
        if (!live) return;
        if (highlighted.current) {
          setActive(highlighted.current);
          keyMoved.current = inView(results.current, document.getElementById(`palette-${highlighted.current}`));
        }
        setJournal(loaded);
        setFresh(true);
      })
      .catch(() => { if (live) setFailed(true); });
    return () => { live = false; };
  }, [vault, searching, retry]);

  const found = journal && trimmed ? searchJournal(journal, trimmed, { section, from, timeZone, today }) : null;
  const items = searchPaletteGroups(query, found, recent, { todayWritten, dark, today, section: activeSection });
  const current = items.find((item) => item.id === active) ?? items[0];
  const emptyText = items.length || !trimmed ? "" : found && fresh ? `No matches for “${trimmed}”.` : failed ? "" : "Searching…";

  const choose = (item: PaletteItem) => {
    if (item.action === "section") { setSection(item.filter ?? null); setActive(null); input.current?.focus(); return; }
    onClose();
    if (item.action === "theme") onToggleTheme();
    else if (item.href) router.push(item.href);
  };

  useLayoutEffect(() => { highlighted.current = journal && current ? current.id : null; });
  const atTop = current === items[0];
  useEffect(() => {
    if (!keyMoved.current) return;
    keyMoved.current = false;
    if (atTop) results.current?.scrollTo({ top: 0 });
    else document.getElementById(`palette-${current?.id}`)?.scrollIntoView({ block: "nearest" });
  }, [atTop, current?.id, journal]);

  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.key === "Escape") { event.preventDefault(); onClose(); return; }
    if (event.key === "Tab") {
      const controls = [...dialog.current?.querySelectorAll<HTMLElement>("input, button:not([disabled])") ?? []].filter((control) => control.getClientRects().length > 0);
      if (!controls.length) return;
      const edge = event.shiftKey ? controls[0] : controls[controls.length - 1];
      if (document.activeElement === edge || !dialog.current?.contains(document.activeElement)) {
        event.preventDefault();
        controls[event.shiftKey ? controls.length - 1 : 0].focus();
      }
      return;
    }
    if (event.target !== input.current) return;
    const step = event.key === "ArrowDown" ? 1 : event.key === "ArrowUp" ? -1 : 0;
    if (step) { event.preventDefault(); keyMoved.current = true; setActive((items[items.indexOf(current) + step] ?? current)?.id ?? null); }
    else if (event.key === "Enter" && current) { event.preventDefault(); choose(current); }
  };

  const groups: { heading: string; items: PaletteItem[] }[] = [];
  items.forEach((item) => {
    if (groups.at(-1)?.heading !== item.group) groups.push({ heading: item.group, items: [] });
    groups.at(-1)!.items.push(item);
  });

  if (!open) return null;
  return (
    <div className="palette-scrim" onMouseDown={(event) => { if (event.target === event.currentTarget) onClose(); }} onKeyDown={onKeyDown}>
      <div ref={dialog} className="palette" role="dialog" aria-modal="true" aria-label="Search">
        <div className="palette-input">
          {icons.search}
          <input
            ref={input}
            autoFocus
            role="combobox"
            aria-label="Search your journal"
            aria-expanded={items.length > 0}
            aria-controls="palette-results"
            aria-activedescendant={current ? `palette-${current.id}` : undefined}
            autoComplete="off"
            maxLength={200}
            placeholder="Search entries, thoughts, goals"
            value={query}
            onChange={(event) => { setQuery(event.target.value); setActive(null); }}
          />
          <kbd className="palette-esc" aria-hidden="true">Esc</kbd>
          <button type="button" className="plain palette-close" onClick={onClose}>Close</button>
        </div>
        <div className="palette-filters">
          <div role="group" aria-label="Section" className="palette-filter">
            <span aria-hidden="true">Section</span>
            {([[null, "All"], ["journal", "Journal"], ["thoughts", "Thoughts"], ["wishlist", "Goals"]] as const).map(([value, label]) => (
              <button key={label} type="button" aria-pressed={activeSection === value} disabled={tagged && value === "wishlist"} onClick={() => { setSection(value); setActive(null); }}>{label}</button>
            ))}
          </div>
          <div role="group" aria-label="Date" className="palette-filter">
            <span aria-hidden="true">Date</span>
            {([["any", "Any time"], ["month", "Past month"], ["year", "Past year"]] as const).map(([value, label]) => (
              <button key={value} type="button" aria-pressed={range === value} disabled={activeSection === "wishlist"} onClick={() => { setRange(value); setActive(null); }}>{label}</button>
            ))}
          </div>
          {!activeSection && (range !== "any" || tagged) && <p className="note">Date and tag filters don&rsquo;t apply to goals.</p>}
        </div>
        {failed && (
          <p className="palette-error" role="alert">Search is unavailable. Try again. <button type="button" onClick={() => setRetry((count) => count + 1)}>Retry</button></p>
        )}
        <div ref={results} id="palette-results" role="listbox" aria-label="Results" className="palette-results" hidden={!items.length}>
          {groups.map((group, groupIndex) => (
            <div key={group.heading} role="group" aria-labelledby={`palette-group-${groupIndex}`}>
              <div id={`palette-group-${groupIndex}`} className="palette-group">{group.heading}</div>
              {group.items.map((item) => (
                <div
                  key={item.id}
                  role="option"
                  id={`palette-${item.id}`}
                  aria-selected={item === current}
                  className="palette-result"
                  onMouseMove={() => { keyMoved.current = false; setActive(item.id); }}
                  onClick={() => choose(item)}
                >
                  <span className="palette-mark">{itemIcon(item, dark)}</span>
                  <span className="palette-text">
                    <strong>{marked(item.title, trimmed)}</strong>
                    {item.detail && <small>{marked(item.detail, trimmed)}</small>}
                  </span>
                  {item === current && <kbd className="palette-enter" aria-hidden="true">Enter</kbd>}
                </div>
              ))}
            </div>
          ))}
          {activeSection && found?.more[activeSection] && <p className="note palette-more">Showing the first 50 – refine your search.</p>}
        </div>
        <div role="status" className={emptyText ? "palette-empty" : undefined}>{emptyText}</div>
        <p className="palette-foot"><span><kbd>↑</kbd><kbd>↓</kbd> to move</span><span><kbd>Enter</kbd> to open</span><span><kbd>Esc</kbd> to close</span></p>
      </div>
    </div>
  );
}
