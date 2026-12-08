"use client";

import { useRouter, useSearchParams } from "next/navigation";
import { Suspense, useCallback, useEffect, useRef, useState } from "react";
import { useDaybook } from "../../components/app-shell";
import { browserTimeZone } from "../../lib/api";
import { appendMemoryPage, memoriesHref, memoryDateParam, memoryRequestPath, onThisDayPath, otherDaysBefore } from "../../lib/memories";
import type { MemoryItem, MemoryPage, OnThisDay } from "../../lib/types";
import { MemoriesView, type DayState } from "./memories-view";

const zoneOf = (ref: { current: string | null }) => ref.current ??= browserTimeZone() || "UTC";

export function MemoriesPage() {
  return <Suspense fallback={<p role="status">Loading memories…</p>}><Memories /></Suspense>;
}

function Memories() {
  const { api, setStatus, today } = useDaybook();
  const router = useRouter();
  const params = useSearchParams();
  const date = memoryDateParam(params.get("date"), today);
  const year = params.get("year");
  const [retry, setRetry] = useState(0);
  const dayKey = `${date}|${retry}`;
  const [result, setResult] = useState<DayState & { key: string } | null>(null);
  const day: DayState = result?.key === dayKey ? result : { status: "loading", items: [], error: "" };
  const [items, setItems] = useState<MemoryItem[]>([]);
  const [cursor, setCursor] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [loaded, setLoaded] = useState(false);
  const [error, setError] = useState("");
  const timeZone = useRef<string | null>(null);
  const request = useRef<AbortController | null>(null);
  const currentItems = useRef<MemoryItem[]>([]);
  const pendingFocus = useRef<{ kind: "day" | "item"; index: number } | null>(null);
  const timeline = useRef<HTMLDivElement>(null);
  const [shown, setShown] = useState(false);
  if (!shown && day.status !== "loading" && (loaded || error !== "")) setShown(true);

  useEffect(() => {
    const controller = new AbortController();
    api<OnThisDay>(onThisDayPath(date, zoneOf(timeZone)), { signal: controller.signal })
      .then((value) => { if (!controller.signal.aborted) setResult({ key: dayKey, status: "ready", items: value.items, error: "" }); })
      .catch((cause: Error) => {
        if (controller.signal.aborted || cause.name === "AbortError") return;
        setResult({ key: dayKey, status: "error", items: [], error: cause.message || "Unable to load memories." });
        setStatus("Unable to load memories.", "error");
      });
    return () => controller.abort();
  }, [api, date, dayKey, setStatus]);

  const load = useCallback(async (after: string | null, fromLoadButton: boolean) => {
    if (request.current) return;
    const controller = new AbortController();
    request.current = controller;
    setLoading(true);
    setError("");
    try {
      const page = await api<MemoryPage>(memoryRequestPath(zoneOf(timeZone), after, otherDaysBefore(today)), { signal: controller.signal });
      if (controller.signal.aborted) return;
      const appended = appendMemoryPage(after ? currentItems.current : [], page.items);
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
  }, [api, setStatus, today]);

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

  return <MemoriesView
    m={{ today, date, year, day, timeline: { items, loaded, loading, error, cursor }, pending: !shown }}
    timelineRef={timeline}
    onPickDate={(value) => router.push(memoriesHref(value, today), { scroll: false })}
    onRetryDay={() => setRetry((value) => value + 1)}
    onLoadOlder={() => void load(cursor, loaded && !error)}
  />;
}
