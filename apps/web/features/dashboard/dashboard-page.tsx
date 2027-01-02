"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { useNowment } from "../../components/app-shell";
import { PageHeading } from "../../components/page-heading";
import { browserTimeZone } from "../../lib/api";
import { withSavedDay, type SavedDay } from "../../lib/dashboard-stats";
import { onThisDayPath } from "../../lib/memories";
import { useResetOn } from "../../components/use-reset-on";
import type { Dashboard, MemoryItem, OnThisDay, WishlistItem } from "../../lib/types";
import { DayEditor } from "../journal/day-editor";
import { HomeView } from "./home-view";
import styles from "./dashboard-page.module.css";

const dashboardPath = (today: string) => `/api/dashboard?month=${today.slice(0, 7)}`;
const memoriesPath = (today: string) => onThisDayPath(today, browserTimeZone() || "UTC");

export function DashboardPage() {
  const { kept, today } = useNowment();
  const { api } = kept;
  const [dashboard, setDashboard] = useState<Dashboard | null>(null);
  const [memories, setMemories] = useState<MemoryItem[] | null | undefined>(undefined);
  const [goals, setGoals] = useState<WishlistItem[] | null | undefined>(undefined);
  const [error, setError] = useState("");
  const [attempt, setAttempt] = useState(0);
  const [saved, setSaved] = useState<SavedDay | null>(null);
  const [leafDay, setLeafDay] = useState("");
  const earlier = useMemo(() => ({
    dashboard: kept.peek<Dashboard>(dashboardPath(today)),
    memories: kept.peek<OnThisDay>(memoriesPath(today))?.items,
    goals: kept.peek<WishlistItem[]>("/api/wishlist")
  }), [kept, today]);

  useResetOn([api, attempt, today], () => setError(""));
  useEffect(() => {
    const controller = new AbortController();
    const live = (cause?: Error) => !controller.signal.aborted && cause?.name !== "AbortError";
    api<Dashboard>(dashboardPath(today), { signal: controller.signal })
      .then((value) => { if (live()) setDashboard(value); })
      .catch((cause: Error) => { if (live(cause)) setError(cause.message || "Unable to refresh the home page."); });
    api<OnThisDay>(memoriesPath(today), { signal: controller.signal })
      .then((page) => { if (live()) setMemories(page.items); })
      .catch((cause: Error) => { if (live(cause)) setMemories((current) => current ?? null); });
    api<WishlistItem[]>("/api/wishlist", { signal: controller.signal })
      .then((items) => { if (live()) setGoals(items); })
      .catch((cause: Error) => { if (live(cause)) setGoals((current) => current ?? null); });
    return () => controller.abort();
  }, [api, attempt, today]);

  const retry = useCallback(() => setAttempt((value) => value + 1), []);
  const keepSaved = useCallback((date: string, content: string) => setSaved({ date, content }), []);
  const leafShown = leafDay === today;
  const editor = <DayEditor date={today} variant="home" onSaved={keepSaved} onSettled={setLeafDay} />;
  const now = { dashboard: dashboard ?? earlier.dashboard, memories: memories === undefined ? earlier.memories : memories, goals: goals === undefined ? earlier.goals : goals };
  const model = leafShown && !error && now.dashboard && now.memories !== undefined && now.goals !== undefined
    ? { today, dashboard: { ...now.dashboard, activity: withSavedDay(now.dashboard.activity, saved?.date === today ? saved : null) }, memories: now.memories, goals: now.goals }
    : null;
  const waiting = !leafShown || model ? null
    : error ? <div className={styles.error} role="alert"><p>{error}</p><button type="button" className="secondary" onClick={retry}>Retry</button></div>
    : <p role="status" className={styles.loading}>Loading your home page…</p>;

  return (
    <>
      <PageHeading className="visually-hidden">Home</PageHeading>
      <HomeView m={model} editor={editor} waiting={waiting} />
    </>
  );
}
