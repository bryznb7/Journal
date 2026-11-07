"use client";

import Link from "next/link";
import { useCallback, useEffect, useState, type ReactNode } from "react";
import { useDaybook } from "../../components/app-shell";
import { LifeWeeks, WordBars, YearHeatmap } from "../../components/charts";
import { icons, sectionIcon, type Section } from "../../components/icons";
import { MoodPicker } from "../../components/mood-picker";
import { PageHeading } from "../../components/page-heading";
import { addDays, lastDays, wordsByDate } from "../../lib/activity";
import { dailyPrompt, lifeWeeks, localDateString } from "../../lib/dates";
import { memoryHref, onThisDayLabel, onThisDayPath } from "../../lib/memories";
import { readPromptOffset, writePromptOffset } from "../../lib/prompt-shuffle";
import { thoughtLabel } from "../../lib/search";
import type { Dashboard, MemoryItem, OnThisDay, WishlistItem } from "../../lib/types";

const longDate = (date: string, options: Intl.DateTimeFormatOptions) => new Date(`${date}T12:00:00`).toLocaleDateString(undefined, options);

function greeting(): string {
  const hour = new Date().getHours();
  return hour < 12 ? "Good morning" : hour < 18 ? "Good afternoon" : "Good evening";
}

// A card title with its section colour mark, so the colour always sits next to a label.
function CardTitle({ section, children }: { section?: Section; children: ReactNode }) {
  return <h2 className={`card-title${section ? ` s-${section}` : ""}`}>{section && <span className="mark">{sectionIcon(section)}</span>}{children}</h2>;
}

export function DashboardPage() {
  const { api, account, userId } = useDaybook();
  const [today, setToday] = useState<string | null>(null);
  const [dashboard, setDashboard] = useState<Dashboard | null>(null);
  const [memories, setMemories] = useState<MemoryItem[] | null>(null);
  const [showAll, setShowAll] = useState(false);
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
      .then((items) => { if (live()) setGoals(items.filter((item) => item.state === "active" || item.state === "upcoming" || item.state === "overdue")); })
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

  const words = wordsByDate(dashboard.activity);
  const startedToday = (words.get(today) ?? 0) > 0;
  const week = lastDays(dashboard.activity, today, 7);
  const entriesThisYear = dashboard.activity.filter((entry) => entry.date > addDays(today, -365)).length;
  const month = dashboard.month;
  const streak = dashboard.streak.count;
  const recent = lastDays(dashboard.activity, today, 30);
  const livedWeeks = dashboard.birthDate ? lifeWeeks(dashboard.birthDate, today) : null;

  return (
    <div className="home">
      {heading}
      <section className="hero">
        <div className="hero-copy">
          <p className="sub">{greeting()}, {name}. It&rsquo;s {longDate(today, { weekday: "long", month: "long", day: "numeric" })}.</p>
          <p className="hero-prompt" aria-live="polite">{dailyPrompt(today, offset)}</p>
          <div className="hero-actions">
            <Link className="button-link primary" href={`/journal/${today}`}>{startedToday ? "Keep writing" : "Start today's entry"}</Link>
            <Link className="button-link" href="/thoughts/new">Capture a thought</Link>
            <button type="button" className="ghost" onClick={() => { setOffset(offset + 1); try { writePromptOffset(localStorage, userId, today, offset + 1); } catch {} }}>Different prompt</button>
          </div>
          <MoodPicker key={today} date={today} />
        </div>
        <div className="week" aria-label="This week">
          <p className="streak">{icons.flame}<strong>{streak}</strong> {streak === 1 ? "day" : "days"} in a row</p>
          <ol>
            {week.map((entry) => (
              <li key={entry.date}>
                <Link className={`minipage${entry.words ? " is-written" : ""}${entry.date === today ? " is-today" : ""}`} href={`/journal/${entry.date}`} aria-label={`${longDate(entry.date, { weekday: "long", month: "long", day: "numeric" })}${entry.words ? ", written" : ""}`}><i /><i /><i /></Link>
                <span aria-hidden="true">{longDate(entry.date, { weekday: "narrow" })}</span>
              </li>
            ))}
          </ol>
          <Link className="link" href="/week">Review your week</Link>
        </div>
      </section>

      <section className="card strip" aria-label="This month">
        <div><span className="label">Days written</span><strong>{month.daysWritten}<small> of {month.elapsedDays}</small></strong><span className="bar"><i style={{ width: `${month.completionPercent}%` }} /></span></div>
        <div><span className="label">Words this month</span><strong>{month.wordsWritten.toLocaleString()}</strong><span className="note">{month.daysWritten ? `about ${Math.round(month.wordsWritten / month.daysWritten).toLocaleString()} per entry` : "Nothing written yet"}</span></div>
        <div><span className="label">Current streak</span><strong>{streak}<small> {streak === 1 ? "day" : "days"}</small></strong><span className="note">{startedToday ? "Written today" : `Write today to make it ${streak + 1}`}</span></div>
        <div><span className="label">Active goals</span><strong>{dashboard.wishlist.active}</strong><span className="note">{dashboard.wishlist.completed} completed</span></div>
      </section>

      <section className="card s-journal">
        <div className="card-head"><CardTitle section="journal">A year of pages</CardTitle><span className="note">{entriesThisYear} {entriesThisYear === 1 ? "entry" : "entries"} in the last 12 months</span><Link className="link" href={`/year/${Number(today.slice(0, 4)) - (today.slice(5, 7) === "01" ? 1 : 0)}`}>Year in review</Link></div>
        <YearHeatmap activity={dashboard.activity} today={today} />
      </section>

      <div className="two">
        <section className="card s-journal">
          <div className="card-head"><CardTitle section="journal">Words per day</CardTitle><span className="note">Last 30 days</span></div>
          {recent.some((entry) => entry.words > 0) ? <WordBars activity={dashboard.activity} today={today} /> : <p className="note">No entries in the last 30 days</p>}
        </section>
        {memories && (
          <section className="card s-memories">
            <div className="card-head"><CardTitle section="memories">On this day</CardTitle><Link className="link" href="/memories">All memories</Link></div>
            {memories.length ? (
              <>
                <ul className="list">
                  {(showAll ? memories : memories.slice(0, 3)).map((item) => (
                    <li key={memoryHref(item)}><Link className="row-link" href={memoryHref(item)}><span className="chip">{onThisDayLabel(item.occurredOn, today)}</span><span className="ellipsis">{item.kind === "journal" ? item.excerpt : thoughtLabel({ title: item.title, content: item.excerpt })}</span></Link></li>
                  ))}
                </ul>
                {memories.length > 3 && <button type="button" className="link" aria-expanded={showAll} onClick={() => setShowAll(!showAll)}>{showAll ? "Show fewer" : `Show all ${memories.length}`}</button>}
              </>
            ) : <p className="note">Nothing from this day in earlier years yet.</p>}
          </section>
        )}
      </div>

      <div className="two">
        <section className="card s-thoughts">
          <div className="card-head"><CardTitle section="thoughts">Recent thoughts</CardTitle><Link className="link" href="/thoughts">See all</Link></div>
          {dashboard.recentThoughts.length ? (
            <ul className="list">
              {dashboard.recentThoughts.slice(0, 4).map((thought) => (
                <li key={thought.id}><Link className="row-link" href={`/thoughts/${thought.id}`}><span className="chip">{thought.typeName}</span><span className="ellipsis">{thoughtLabel(thought)}</span></Link></li>
              ))}
            </ul>
          ) : <p className="note">Your next idea can start here.</p>}
        </section>
        <section className="card s-wishlist">
          <div className="card-head"><CardTitle section="wishlist">Goals in progress</CardTitle><Link className="link" href="/wishlist">Open wishlist</Link></div>
          {goals && goals.length > 0 ? (
            <ul className="list">
              {goals.slice(0, 5).map((goal) => (
                <li key={goal.id}><span className="ellipsis">{goal.title}</span><span className="progress"><span className="bar"><i style={{ width: `${goal.progress}%` }} /></span>{goal.progress}%</span></li>
              ))}
            </ul>
          ) : goals ? <p className="note">No goals in progress yet.</p> : null}
        </section>
      </div>

      <section className="card">
        <div className="card-head"><CardTitle>Life in weeks</CardTitle>{livedWeeks !== null && <span className="note">{livedWeeks.toLocaleString()} of 5,200 weeks lived</span>}</div>
        {livedWeeks !== null ? <LifeWeeks weeks={livedWeeks} /> : <Link className="link" href="/settings">Add your birth date to see your life in weeks.</Link>}
      </section>
    </div>
  );
}
