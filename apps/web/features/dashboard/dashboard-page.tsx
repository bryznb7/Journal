"use client";

import { useCallback, useEffect, useState } from "react";
import { useDaybook } from "../../components/app-shell";
import { PageHeading } from "../../components/page-heading";
import { browserTimeZone } from "../../lib/api";
import { onThisDayPath } from "../../lib/memories";
import { useResetOn } from "../../components/use-reset-on";
import type { Dashboard, MemoryItem, OnThisDay, WishlistItem } from "../../lib/types";
import { DayEditor } from "../journal/day-editor";
import { HomeView } from "./home-view";
import styles from "./dashboard-page.module.css";

export function DashboardPage() {
  const { api, today } = useDaybook();
  const [dashboard, setDashboard] = useState<Dashboard | null>(null);
  const [memories, setMemories] = useState<MemoryItem[] | null>(null);
  const [goals, setGoals] = useState<WishlistItem[] | null>(null);
  const [error, setError] = useState("");
  const [attempt, setAttempt] = useState(0);

  useResetOn([api, attempt, today], () => setError(""));
  useEffect(() => {
    const controller = new AbortController();
    const live = () => !controller.signal.aborted;
    api<Dashboard>(`/api/dashboard?month=${today.slice(0, 7)}`, { signal: controller.signal })
      .then((value) => { if (live()) setDashboard(value); })
      .catch((cause: Error) => {
        if (live() && cause.name !== "AbortError") setError(cause.message || "Unable to refresh the home page.");
      });
    const timeZone = browserTimeZone() || "UTC";
    api<OnThisDay>(onThisDayPath(today, timeZone), { signal: controller.signal })
      .then((page) => { if (live()) setMemories(page.items); })
      .catch(() => {});
    api<WishlistItem[]>("/api/wishlist", { signal: controller.signal })
      .then((items) => { if (live()) setGoals(items); })
      .catch(() => {});
    return () => controller.abort();
  }, [api, attempt, today]);

  const retry = useCallback(() => setAttempt((value) => value + 1), []);
  const heading = <PageHeading className="visually-hidden">Home</PageHeading>;

  if (error || !dashboard || !today) {
    return (
      <>
        {heading}
        {error && <div className={styles.error} role="alert"><p>{error}</p><button type="button" className="secondary" onClick={retry}>Retry</button></div>}
        {!dashboard && !error && <p role="status" className={styles.loading}>Loading your home page…</p>}
      </>
    );
  }

  return (
    <>
      {heading}
      <HomeView m={{ today, dashboard, memories, goals }} editor={<DayEditor date={today} variant="home" />} />
    </>
  );
}
