"use client";

import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useCallback, useEffect, useMemo, useRef, useState, type MouseEvent } from "react";
import { useDaybook } from "./app-shell";
import { createSearchNavigation, routeIdentity, searchResultHref, thoughtLabel } from "../lib/search";
import type { SearchResult, Thought } from "../lib/types";

const groups = [["journal", "Journal"], ["thoughts", "Thoughts"], ["wishlist", "Wishlist"]] as const;

export function GlobalSearch() {
  const { api } = useDaybook();
  const router = useRouter();
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const route = routeIdentity(pathname, searchParams.toString());
  const wrapper = useRef<HTMLDivElement>(null);
  const input = useRef<HTMLInputElement>(null);
  const firstResult = useRef<HTMLAnchorElement>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const controller = useRef<AbortController | null>(null);
  const navigation = useMemo(() => createSearchNavigation(
    () => input.current?.focus(),
    (callback) => requestAnimationFrame(callback),
    (frame) => cancelAnimationFrame(frame)
  ), []);
  const [results, setResults] = useState<SearchResult | null>(null);
  const [error, setError] = useState("");
  const open = results !== null || !!error;
  const firstGroup = results && groups.find(([key]) => results[key].length)?.[0];

  const close = useCallback(() => {
    if (timer.current) clearTimeout(timer.current);
    controller.current?.abort();
    setResults(null);
    setError("");
  }, []);

  useEffect(() => () => { close(); navigation.cancel(); }, [close, navigation]);
  useEffect(() => {
    close();
    navigation.changed(route);
  }, [route, close, navigation]);
  useEffect(() => {
    const outside = (event: Event) => {
      if (!wrapper.current?.contains(event.target as Node)) {
        close();
        navigation.cancel();
      }
    };
    const escape = (event: KeyboardEvent) => {
      if (event.key === "Escape" && (open || document.activeElement === input.current)) {
        close();
        navigation.cancel();
        input.current?.focus();
      }
    };
    document.addEventListener("pointerdown", outside);
    document.addEventListener("focusin", outside);
    document.addEventListener("keydown", escape);
    return () => {
      document.removeEventListener("pointerdown", outside);
      document.removeEventListener("focusin", outside);
      document.removeEventListener("keydown", escape);
    };
  }, [close, navigation, open]);

  const search = (value: string) => {
    close();
    navigation.cancel();
    const query = value.trim();
    if (!query) return;
    const next = new AbortController();
    controller.current = next;
    timer.current = setTimeout(() => {
      api<SearchResult>(`/api/search?q=${encodeURIComponent(query)}`, { signal: next.signal })
        .then((value) => { if (!next.signal.aborted) setResults(value); })
        .catch((cause: Error) => {
          if (!next.signal.aborted && cause.name !== "AbortError") setError(cause.message || "Search failed.");
        });
    }, 250);
  };

  const navigate = (event: MouseEvent<HTMLAnchorElement>, href: string) => {
    if (event.ctrlKey || event.metaKey || event.shiftKey || event.altKey || event.button !== 0) return;
    event.preventDefault();
    close();
    navigation.select(href, route);
    router.push(href);
  };

  return (
    <div className="global-search-wrap" ref={wrapper}>
      <label className="visually-hidden" htmlFor="global-search">Search your Daybook</label>
      <svg className="search-icon" viewBox="0 0 24 24" aria-hidden="true"><circle cx="11" cy="11" r="6.5"/><path d="m16 16 4 4"/></svg>
      <input
        ref={input}
        id="global-search"
        type="search"
        role="combobox"
        aria-haspopup="dialog"
        aria-controls="search-results"
        aria-expanded={open}
        autoComplete="off"
        maxLength={200}
        placeholder="Search your entries, thoughts, or wishes…"
        onChange={(event) => search(event.target.value)}
        onKeyDown={(event) => {
          if (event.key === "ArrowDown" && open && firstResult.current) {
            event.preventDefault();
            firstResult.current.focus();
          }
        }}
      />
      <div id="search-results" role="dialog" aria-label="Search results" hidden={!open}>
        {error && <p role="alert">{error}</p>}
        {results && groups.map(([key, heading]) => {
          const items = results[key];
          if (!items.length) return null;
          return <section key={key} aria-label={heading}>
            <h2>{heading}</h2>
            <ul>{items.map((item, index) => {
              const href = searchResultHref(key, item);
              const title = key === "journal" ? (item as SearchResult["journal"][number]).date
                : key === "thoughts" ? thoughtLabel(item as Thought)
                : (item as SearchResult["wishlist"][number]).title;
              const excerpt = "content" in item ? item.content : item.notes;
              return <li key={href}>
                <a href={href} ref={key === firstGroup && index === 0 ? firstResult : undefined} onClick={(event) => navigate(event, href)}>
                  <strong>{title}</strong><span>{excerpt.slice(0, 160)}</span>
                </a>
              </li>;
            })}</ul>
          </section>;
        })}
        {results && !groups.some(([key]) => results[key].length) && <p role="status">No matches found.</p>}
      </div>
    </div>
  );
}
