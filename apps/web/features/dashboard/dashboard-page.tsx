"use client";

import { useCallback, useEffect, useState } from "react";
import { useDaybook } from "../../components/app-shell";
import { PageHeading } from "../../components/page-heading";
import { wordsByDate } from "../../lib/activity";
import { dailyPrompt, localDateString } from "../../lib/dates";
import { onThisDayPath } from "../../lib/memories";
import { readPromptOffset, writePromptOffset } from "../../lib/prompt-shuffle";
import type { Dashboard, MemoryItem, OnThisDay, WishlistItem } from "../../lib/types";
import { HomeView } from "./home-view";

function greeting(): string {
  const hour = new Date().getHours();
  return hour < 12 ? "Good morning" : hour < 18 ? "Good afternoon" : "Good evening";
}

export function DashboardPage() {
  const { api, account, userId } = useDaybook();
  const [today, setToday] = useState<string | null>(null);
  const [dashboard, setDashboard] = useState<Dashboard | null>(null);
  const [memories, setMemories] = useState<MemoryItem[] | null>(null);
  const [goals, setGoals] = useState<WishlistItem[] | null>(null);
  const [error, setError] = useState("");
  const [attempt, setAttempt] = useState(0);
  const [offset, setOffset] = useState(0);

  useEffect(() => {
    const current = localDateString();
    setToday(current);
    const controller = new AbortController();
    const live = () => !controller.signal.aborted;
    setError("");
    api<Dashboard>(`/api/dashboard?month=${current.slice(0, 7)}`, { signal: controller.signal })
      .then((value) => { if (live()) setDashboard(value); })
      .catch((cause: Error) => {
        if (live() && cause.name !== "AbortError") setError(cause.message || "Unable to refresh the home page.");
      });
    // The two side cards are optional: when they fail to load they simply stay empty.
    const timeZone = Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC";
    api<OnThisDay>(onThisDayPath(current, timeZone), { signal: controller.signal })
      .then((page) => { if (live()) setMemories(page.items); })
      .catch(() => {});
    api<WishlistItem[]>("/api/wishlist", { signal: controller.signal })
      .then((items) => { if (live()) setGoals(items); })
      .catch(() => {});
    return () => controller.abort();
  }, [api, attempt]);

  useEffect(() => {
    if (today) try { setOffset(readPromptOffset(localStorage, userId, today)); } catch {}
  }, [userId, today]);

  const retry = useCallback(() => setAttempt((value) => value + 1), []);
  const name = account.name.split(/\s+/)[0] || "there";
  const heading = <PageHeading className="visually-hidden">Home</PageHeading>;

  if (error || !dashboard || !today) {
    return (
      <>
        {heading}
        {error && <div className="dashboard-error" role="alert"><p>{error}</p><button type="button" onClick={retry}>Retry</button></div>}
        {!dashboard && !error && <p role="status" className="dashboard-loading">Loading your home page…</p>}
      </>
    );
  }

  const startedToday = (wordsByDate(dashboard.activity).get(today) ?? 0) > 0;
  const onNewPrompt = () => { setOffset(offset + 1); try { writePromptOffset(localStorage, userId, today, offset + 1); } catch {} };

  return (
    <>
      {heading}
      <HomeView m={{ today, name, greeting: greeting(), prompt: dailyPrompt(today, offset), startedToday, onNewPrompt, dashboard, memories, goals }} />
    </>
  );
}
