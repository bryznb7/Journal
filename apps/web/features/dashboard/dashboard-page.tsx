"use client";

import Link from "next/link";
import { useCallback, useEffect, useState } from "react";
import { useDaybook } from "../../components/app-shell";
import { PageHeading } from "../../components/page-heading";
import { lifeWeeks, localDateString } from "../../lib/dates";
import { thoughtLabel } from "../../lib/search";
import type { Dashboard } from "../../lib/types";

const quickActions = [
  ["New entry", "Start writing", "/journal/", "▧"],
  ["Add thought", "Capture an idea", "/thoughts/new", "◉"],
  ["Add to wishlist", "Save for later", "/wishlist?new=1", "♡"],
  ["Settings", "Customize app", "/settings", "⚙"]
] as const;

export function DashboardPage() {
  const { api } = useDaybook();
  const [today, setToday] = useState<string | null>(null);
  const [dashboard, setDashboard] = useState<Dashboard | null>(null);
  const [error, setError] = useState("");
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    const current = localDateString();
    setToday(current);
    const controller = new AbortController();
    setError("");
    api<Dashboard>(`/api/dashboard?month=${current.slice(0, 7)}`, { signal: controller.signal })
      .then((value) => { if (!controller.signal.aborted) setDashboard(value); })
      .catch((cause: Error) => {
        if (!controller.signal.aborted && cause.name !== "AbortError") setError(cause.message || "Unable to refresh dashboard.");
      });
    return () => controller.abort();
  }, [api, attempt]);

  const retry = useCallback(() => setAttempt((value) => value + 1), []);
  const livedWeeks = dashboard?.birthDate && today ? lifeWeeks(dashboard.birthDate, today) : null;
  const monthName = today ? new Date(`${today.slice(0, 7)}-01T00:00:00`).toLocaleDateString(undefined, { month: "long", year: "numeric" }) : "This month";

  return (
    <>
      <section className="life-weeks-hero" aria-labelledby="dashboard-heading">
        <div className="life-weeks-copy">
          <PageHeading><span id="dashboard-heading">Dashboard</span></PageHeading>
          <p>Your day, in context.</p>
          {livedWeeks !== null ? (
            <div className="life-weeks-details">
              <strong className="life-weeks-title">Life in weeks</strong>
              <span className="life-weeks-count">{livedWeeks.toLocaleString()} of 5,200 weeks</span>
              <span className="life-weeks-legend">Each dot represents one week.</span>
              <span className="life-weeks-legend">Filled dots mark weeks lived. The outlined dot marks this week.</span>
            </div>
          ) : dashboard ? <Link className="journal-view-link" href="/settings">Add your birth date to see your life in weeks.</Link> : null}
        </div>
        {livedWeeks !== null && (
          <div className="life-weeks-grid" role="img" aria-label={`${livedWeeks} weeks lived`}>
            {Array.from({ length: 5200 }, (_, position) => {
              const year = position % 100;
              const week = Math.floor(position / 100);
              const index = year * 52 + week;
              return <span key={position} aria-hidden="true" className={`life-week${index < livedWeeks ? " is-lived" : ""}${index === livedWeeks - 1 ? " is-current" : ""}${year && year % 10 === 0 ? " is-decade" : ""}`} />;
            })}
          </div>
        )}
      </section>
      {error && <div className="dashboard-error" role="alert"><p>{error}</p><button type="button" onClick={retry}>Retry dashboard</button></div>}
      {!dashboard && !error && <p role="status" className="dashboard-loading">Loading dashboard…</p>}
      {dashboard && (
        <div className="dashboard-layout">
          <aside className="dashboard-summary" aria-label="Writing summary">
            <section className="journal-streak-card">
              <h2>Writing streak</h2>
              <strong className="journal-streak-value">{dashboard.streak.count ? `${dashboard.streak.count} days` : "Start today"}</strong>
              <p className="journal-streak-copy">{dashboard.streak.count ? "Keep the momentum going!" : "Your next entry starts the rhythm."}</p>
            </section>
            <section className="journal-month-card" aria-label="Monthly writing statistics">
              <h2>{monthName}</h2>
              <dl className="dashboard-stats">
                <div><dt>Days written</dt><dd>{dashboard.month.daysWritten}</dd></div>
                <div><dt>Words written</dt><dd>{dashboard.month.wordsWritten}</dd></div>
                <div><dt>Month completion</dt><dd>{dashboard.month.completionPercent}%</dd></div>
              </dl>
            </section>
          </aside>
          <section className="dashboard-main" aria-label="Dashboard actions and thoughts">
            <section className="dashboard-card dashboard-quick-actions">
              <h2>Quick actions</h2>
              {quickActions.map(([label, hint, href, icon]) => <Link key={label} className="journal-quick-action" href={label === "New entry" ? `${href}${today}` : href}>
                <span className="journal-action-icon" aria-hidden="true">{icon}</span><strong>{label}</strong><small>{hint}</small>
              </Link>)}
            </section>
            <section className="dashboard-card recent-thoughts">
              <h2>Recent thoughts</h2>
              {dashboard.recentThoughts.slice(0, 3).map((thought) => <Link key={thought.id} className="journal-recent-thought" href={`/thoughts/${thought.id}`}>
                <span className="journal-thought-icon" aria-hidden="true">◉</span>
                <strong>{thoughtLabel(thought)}</strong>
                <time dateTime={thought.updatedAt}>{new Date(thought.updatedAt).toLocaleDateString(undefined, { month: "short", day: "numeric" })}</time>
              </Link>)}
              {!dashboard.recentThoughts.length && <p>Your next idea can start here.</p>}
              <Link className="journal-view-link" href="/thoughts">View all thoughts</Link>
            </section>
          </section>
          <section className="dashboard-card wishlist-progress">
            <h2>Wishlist</h2>
            <dl className="dashboard-wishlist-summary">
              <div><dt>Active</dt><dd>{dashboard.wishlist.active}</dd></div>
              <div><dt>Completed</dt><dd>{dashboard.wishlist.completed}</dd></div>
              <div><dt>Dropped</dt><dd>{dashboard.wishlist.dropped}</dd></div>
            </dl>
            <Link className="journal-view-link" href="/wishlist">View wishlist</Link>
          </section>
        </div>
      )}
    </>
  );
}
