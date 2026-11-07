"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { useDaybook } from "../../components/app-shell";
import { MoodBars } from "../../components/charts";
import { PageHead } from "../../components/page-head";
import { goalsCompletedIn, moodByMonth, moodByWeekday, weekdayName } from "../../lib/review";
import type { MoodCheckin, WishlistItem, YearReview } from "../../lib/types";

const dayLabel = (date: string) => new Date(`${date}T12:00:00`).toLocaleDateString(undefined, { month: "long", day: "numeric" });

export function YearPage({ year }: { year: number }) {
  const { api } = useDaybook();
  const [data, setData] = useState<{ review: YearReview; goals: WishlistItem[]; moods: MoodCheckin[] } | null>(null);
  const [error, setError] = useState(false);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;
    setData(null);
    setError(false);
    Promise.all([
      api<YearReview>(`/api/review/year/${year}`, { signal }),
      api<WishlistItem[]>("/api/wishlist", { signal }),
      // Mood is optional: a failed read must not hide the review.
      api<MoodCheckin[]>(`/api/mood?from=${year}-01-01&to=${year}-12-31`, { signal }).catch(() => []),
    ])
      .then(([review, goals, moods]) => { if (!signal.aborted) setData({ review, goals, moods }); })
      .catch((cause: Error) => { if (!signal.aborted && cause.name !== "AbortError") setError(true); });
    return () => controller.abort();
  }, [api, year, attempt]);

  const head = (
    <PageHead section="journal" title={`${year} in review`} sub="Your year of pages at a glance.">
      <div className="page-actions">
        <Link className="ghost" href={`/year/${year - 1}`}>Previous year</Link>
        {year < new Date().getFullYear() && <Link className="ghost" href={`/year/${year + 1}`}>Next year</Link>}
      </div>
    </PageHead>
  );
  if (error) return <>{head}<div className="dashboard-error" role="alert"><p>Unable to load this year.</p><button type="button" onClick={() => setAttempt((value) => value + 1)}>Retry</button></div></>;
  if (!data) return <>{head}<p role="status" className="dashboard-loading">Loading {year}…</p></>;

  const { review } = data;
  return (
    <>
      {head}
      {review.daysWritten === 0 ? <p className="note">No entries in {year}.</p> : (
        <section className="card strip" aria-label={`${year} summary`}>
          <div><span className="label">Days written</span><strong>{review.daysWritten}</strong></div>
          <div><span className="label">Total words</span><strong>{review.totalWords.toLocaleString()}</strong></div>
          {review.longestEntry && <div><span className="label">Longest entry</span><strong>{review.longestEntry.words.toLocaleString()}<small> words</small></strong><Link className="note" href={`/journal/${review.longestEntry.date}`}>{dayLabel(review.longestEntry.date)}</Link></div>}
          {review.busiestWeekday && <div><span className="label">Busiest weekday</span><strong>{weekdayName(review.busiestWeekday.weekday)}</strong><span className="note">{review.busiestWeekday.days} days</span></div>}
          {review.longestStreak && <div><span className="label">Longest streak</span><strong>{review.longestStreak.count}<small> days</small></strong><span className="note">{dayLabel(review.longestStreak.startsOn)} to {dayLabel(review.longestStreak.endsOn)}</span></div>}
          <div><span className="label">Goals completed</span><strong>{goalsCompletedIn(data.goals, year)}</strong></div>
        </section>
      )}
      {data.moods.length > 0 && <section className="card">
        <div className="card-head"><h2 className="card-title">Mood</h2><span className="note">{data.moods.length} {data.moods.length === 1 ? "day" : "days"} rated</span></div>
        <span className="label">By weekday</span>
        <MoodBars label="Average mood by weekday" items={moodByWeekday(data.moods)} />
        <span className="label">By month</span>
        <MoodBars label="Average mood by month" items={moodByMonth(data.moods)} />
      </section>}
    </>
  );
}
