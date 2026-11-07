"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { useDaybook } from "../../components/app-shell";
import { PageHead } from "../../components/page-head";
import { addDays } from "../../lib/activity";
import { localDateString, localDayRange } from "../../lib/dates";
import { MOOD_LABELS, goalsDue, weekSummary } from "../../lib/review";
import { thoughtLabel } from "../../lib/search";
import type { Dashboard, MoodCheckin, Thought, WishlistItem } from "../../lib/types";

type Week = { today: string; dashboard: Dashboard; thoughts: Thought[]; goals: WishlistItem[]; moods: MoodCheckin[] };

const dayLabel = (date: string) => new Date(`${date}T12:00:00`).toLocaleDateString(undefined, { weekday: "long", month: "long", day: "numeric" });

export function WeekPage() {
  const { api } = useDaybook();
  const [week, setWeek] = useState<Week | null>(null);
  const [error, setError] = useState(false);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    const today = localDateString();
    const controller = new AbortController();
    const { signal } = controller;
    setError(false);
    Promise.all([
      api<Dashboard>(`/api/dashboard?month=${today.slice(0, 7)}`, { signal }),
      api<Thought[]>(`/api/thoughts?from=${localDayRange(addDays(today, -6)).from}&to=${localDayRange(today).to}`, { signal }),
      api<WishlistItem[]>("/api/wishlist", { signal }),
      // Mood is optional: a failed read must not hide the week.
      api<MoodCheckin[]>(`/api/mood?from=${addDays(today, -6)}&to=${today}`, { signal }).catch(() => []),
    ])
      .then(([dashboard, thoughts, goals, moods]) => { if (!signal.aborted) setWeek({ today, dashboard, thoughts, goals, moods }); })
      .catch((cause: Error) => { if (!signal.aborted && cause.name !== "AbortError") setError(true); });
    return () => controller.abort();
  }, [api, attempt]);

  const head = <PageHead section="home" title="Your week" sub="The last seven days at a glance." />;
  if (error) return <>{head}<div className="dashboard-error" role="alert"><p>Unable to load your week.</p><button type="button" onClick={() => setAttempt((value) => value + 1)}>Retry</button></div></>;
  if (!week) return <>{head}<p role="status" className="dashboard-loading">Loading your week…</p></>;

  const { days, daysWritten, totalWords } = weekSummary(week.dashboard.activity, week.today);
  const due = goalsDue(week.goals, week.today);
  const moodOf = new Map(week.moods.map((row) => [row.date, row.mood]));

  return (
    <>
      {head}
      <section className="card strip" aria-label="This week">
        <div><span className="label">Days written</span><strong>{daysWritten}<small> of 7</small></strong></div>
        <div><span className="label">Words</span><strong>{totalWords.toLocaleString()}</strong></div>
        <div><span className="label">Thoughts captured</span><strong>{week.thoughts.length}</strong></div>
        <div><span className="label">Goals due or overdue</span><strong>{due.length}</strong></div>
      </section>

      <section className="card s-journal">
        <div className="card-head"><h2 className="card-title">Journal</h2></div>
        <ul className="list">
          {days.map((day) => {
            const words = day.words ? `${day.words.toLocaleString()} words` : "Not written";
            const mood = moodOf.get(day.date);
            return <li key={day.date}><Link className="row-link" href={`/journal/${day.date}`}><span className="ellipsis">{dayLabel(day.date)}</span><span className="note">{mood ? `${MOOD_LABELS[mood - 1]} · ${words}` : words}</span></Link></li>;
          })}
        </ul>
      </section>

      <div className="two">
        <section className="card s-thoughts">
          <div className="card-head"><h2 className="card-title">Thoughts</h2><span className="note">{week.thoughts.length} this week</span></div>
          {week.thoughts.length ? (
            <ul className="list">
              {week.thoughts.map((thought) => (
                <li key={thought.id}><Link className="row-link" href={`/thoughts/${thought.id}`}><span className="chip">{thought.typeName}</span><span className="ellipsis">{thoughtLabel(thought)}</span></Link></li>
              ))}
            </ul>
          ) : <p className="note">No thoughts captured this week.</p>}
        </section>
        <section className="card s-wishlist">
          <div className="card-head"><h2 className="card-title">Goals due or overdue</h2><Link className="link" href="/wishlist">Open wishlist</Link></div>
          {due.length ? (
            <ul className="list">
              {due.map(({ item, overdue }) => (
                <li key={item.id}><span className="ellipsis">{item.title}</span><span className="note">{overdue ? "Overdue" : dayLabel(item.endsOn)}</span></li>
              ))}
            </ul>
          ) : <p className="note">No goals due this week.</p>}
        </section>
      </div>
    </>
  );
}
