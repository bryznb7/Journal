"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { useDaybook } from "../../components/app-shell";
import { useResetOn } from "../../components/use-reset-on";
import { PageHead } from "../../components/page-head";
import { addDays } from "../../lib/activity";
import { localDayRange } from "../../lib/dates";
import { goalsDue, weekSummary } from "../../lib/review";
import { thoughtLabel } from "../../lib/search";
import type { Dashboard, Thought, WishlistItem } from "../../lib/types";

type Week = { today: string; dashboard: Dashboard; thoughts: Thought[]; goals: WishlistItem[] };

const dayLabel = (date: string) => new Date(`${date}T12:00:00`).toLocaleDateString(undefined, { weekday: "long", month: "long", day: "numeric" });

export function WeekPage() {
  const { api, today } = useDaybook();
  const [week, setWeek] = useState<Week | null>(null);
  const [error, setError] = useState(false);
  const [attempt, setAttempt] = useState(0);

  useResetOn([api, attempt, today], () => setError(false));
  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;
    Promise.all([
      api<Dashboard>(`/api/dashboard?month=${today.slice(0, 7)}`, { signal }),
      api<Thought[]>(`/api/thoughts?from=${localDayRange(addDays(today, -6)).from}&to=${localDayRange(today).to}`, { signal }),
      api<WishlistItem[]>("/api/wishlist", { signal }),
    ])
      .then(([dashboard, thoughts, goals]) => { if (!signal.aborted) setWeek({ today, dashboard, thoughts, goals }); })
      .catch((cause: Error) => { if (!signal.aborted && cause.name !== "AbortError") setError(true); });
    return () => controller.abort();
  }, [api, attempt, today]);

  const head = <PageHead section="home" title="Your week" sub="The last seven days at a glance." />;
  if (error) return <>{head}<div className="dashboard-error" role="alert"><p>Unable to load your week.</p><button type="button" onClick={() => setAttempt((value) => value + 1)}>Retry</button></div></>;
  if (!week) return <>{head}<p role="status" className="dashboard-loading">Loading your week…</p></>;

  const { days, daysWritten, totalWords } = weekSummary(week.dashboard.activity, week.today);
  const due = goalsDue(week.goals, week.today);

  const thoughtCount = week.thoughts.length;
  // The week in words, not a row of number tiles.
  const summary = `You wrote on ${daysWritten} of the last 7 days, ${totalWords.toLocaleString()} ${totalWords === 1 ? "word" : "words"} in all. `
    + `${thoughtCount ? `${thoughtCount} ${thoughtCount === 1 ? "thought" : "thoughts"} captured` : "No thoughts captured"}, `
    + `${due.length ? `${due.length} ${due.length === 1 ? "goal is" : "goals are"} due or overdue.` : "and no goals are due."}`;

  return (
    <>
      {head}
      <section className="sheet review-sheet" aria-label="This week">
        <p className="review-lede">{summary}</p>
        <section className="review-part" data-section="journal" aria-labelledby="week-journal">
          <h2 id="week-journal"><span className="tab" aria-hidden="true" />Journal</h2>
          <ul className="list">
            {days.map((day) => (
              <li key={day.date}><Link className="row-link" href={`/journal/${day.date}`}><span className="ellipsis">{dayLabel(day.date)}</span><span className="note">{day.words ? `${day.words.toLocaleString()} words` : "Not written"}</span></Link></li>
            ))}
          </ul>
        </section>
        <div className="review-two">
          <section className="review-part" data-section="thoughts" aria-labelledby="week-thoughts">
            <h2 id="week-thoughts"><span className="tab" aria-hidden="true" />Thoughts</h2>
            {thoughtCount ? (
              <ul className="list">
                {week.thoughts.map((thought) => (
                  <li key={thought.id}><Link className="row-link" href={`/thoughts/${thought.id}`}><span className="chip">{thought.typeName}</span><span className="ellipsis">{thoughtLabel(thought)}</span></Link></li>
                ))}
              </ul>
            ) : <p className="note">No thoughts captured this week.</p>}
          </section>
          <section className="review-part" data-section="wishlist" aria-labelledby="week-goals">
            <div className="review-part-head"><h2 id="week-goals"><span className="tab" aria-hidden="true" />Goals due or overdue</h2><Link className="home-link" href="/wishlist">Open wishlist</Link></div>
            {due.length ? (
              <ul className="list">
                {due.map(({ item, overdue }) => (
                  <li key={item.id}><span className="ellipsis">{item.title}</span><span className="note">{overdue ? "Overdue" : dayLabel(item.endsOn)}</span></li>
                ))}
              </ul>
            ) : <p className="note">No goals due this week.</p>}
          </section>
        </div>
      </section>
    </>
  );
}
