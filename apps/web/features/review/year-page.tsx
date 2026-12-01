"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { useDaybook } from "../../components/app-shell";
import { useResetOn } from "../../components/use-reset-on";
import { PageHead } from "../../components/page-head";
import { LifeWeeks, YearHeatmap } from "../../components/charts";
import { lifeWeeks } from "../../lib/dates";
import { goalsCompletedIn, weekdayName } from "../../lib/review";
import type { Dashboard, WishlistItem, YearReview } from "../../lib/types";

const dayLabel = (date: string) => new Date(`${date}T12:00:00`).toLocaleDateString(undefined, { month: "long", day: "numeric" });

export function YearPage({ year }: { year: number }) {
  const { api, today } = useDaybook();
  // The last twelve months and Life in weeks moved here from Home; like Home's optional parts, a failed load just leaves them out.
  const [recent, setRecent] = useState<Dashboard | null>(null);
  useEffect(() => {
    const controller = new AbortController();
    api<Dashboard>(`/api/dashboard?month=${today.slice(0, 7)}`, { signal: controller.signal })
      .then((value) => { if (!controller.signal.aborted) setRecent(value); })
      .catch(() => {});
    return () => controller.abort();
  }, [api, today]);
  const [data, setData] = useState<{ review: YearReview; goals: WishlistItem[] } | null>(null);
  const [error, setError] = useState(false);
  const [attempt, setAttempt] = useState(0);

  useResetOn([api, year, attempt], () => { setData(null); setError(false); });
  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;
    Promise.all([
      api<YearReview>(`/api/review/year/${year}`, { signal }),
      api<WishlistItem[]>("/api/wishlist", { signal }),
    ])
      .then(([review, goals]) => { if (!signal.aborted) setData({ review, goals }); })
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
        // The year told as a short page of sentences, not a grid of number tiles.
        <section className="sheet review-sheet year-story" aria-label={`${year} summary`}>
          <p>You wrote on <strong>{review.daysWritten.toLocaleString()} {review.daysWritten === 1 ? "day" : "days"}</strong> in {year}, <strong>{review.totalWords.toLocaleString()} {review.totalWords === 1 ? "word" : "words"}</strong> in all.</p>
          {review.longestEntry && <p>Your longest entry ran to <strong>{review.longestEntry.words.toLocaleString()} words</strong>, on <Link href={`/journal/${review.longestEntry.date}`}>{dayLabel(review.longestEntry.date)}</Link>.</p>}
          {review.busiestWeekday && <p>You wrote most on <strong>{weekdayName(review.busiestWeekday.weekday)}s</strong>: {review.busiestWeekday.days} of them.</p>}
          {review.longestStreak && <p>Your longest run was <strong>{review.longestStreak.count} days in a row</strong>, {dayLabel(review.longestStreak.startsOn)} to {dayLabel(review.longestStreak.endsOn)}.</p>}
          <p>{(() => { const done = goalsCompletedIn(data.goals, year); return done ? <>You completed <strong>{done} {done === 1 ? "goal" : "goals"}</strong>.</> : "No goals completed yet."; })()}</p>
        </section>
      )}
      {recent && (() => { const lived = recent.birthDate ? lifeWeeks(recent.birthDate, today) : null; return (
        <section className="sheet review-sheet year-pages" aria-labelledby="year-pages">
          <h2 id="year-pages">Your last twelve months</h2>
          <YearHeatmap activity={recent.activity} today={today} />
          <section className="life-part" aria-labelledby="year-life">
            <h3 id="year-life">Life in weeks</h3>
            {lived !== null ? (
              <>
                <p className="note">{`${lived.toLocaleString()} of 5,200 weeks. Each square is one week; the bright one is this week, still being written.`}</p>
                <LifeWeeks weeks={lived} />
              </>
            ) : <p className="note">Add your birth date in <Link href="/settings">Settings</Link> to see your life in weeks.</p>}
          </section>
        </section>
      ); })()}
    </>
  );
}
