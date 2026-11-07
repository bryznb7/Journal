import { averageWritten, heatLevel, heatmapDays, lastDays } from "../lib/activity";
import type { Dashboard } from "../lib/types";
import { MOOD_LABELS } from "../lib/review";

type Activity = Dashboard["activity"];

const day = (date: string, options: Intl.DateTimeFormatOptions) => new Date(`${date}T12:00:00`).toLocaleDateString(undefined, options);
const plural = (words: number) => `${words.toLocaleString()} ${words === 1 ? "word" : "words"}`;

// One sequential hue (--heat-0..4). Every cell has a hover title and the legend explains the steps.
export function YearHeatmap({ activity, today }: { activity: Activity; today: string }) {
  const days = heatmapDays(activity, today);
  const weeks = days.length / 7;
  const months = days.filter((_, index) => index % 7 === 0).map((first, column) => ({
    key: first.date,
    column,
    label: !first.future && first.date.slice(8) <= "07" ? day(first.date, { month: "short" }) : ""
  }));
  return (
    <figure className="heat">
      <div className="heat-months" aria-hidden="true" style={{ gridTemplateColumns: `repeat(${weeks}, 1fr)` }}>
        {months.map((month) => <span key={month.key} style={{ gridColumn: month.column + 1 }}>{month.label}</span>)}
      </div>
      <div className="heat-grid" role="img" aria-label="Words written each day over the last year" style={{ gridTemplateColumns: `repeat(${weeks}, 1fr)` }}>
        {days.map((cell) => cell.future
          ? <i key={cell.date} className="is-future" />
          : <i key={cell.date} className={`l${heatLevel(cell.words)}`} title={`${day(cell.date, { weekday: "short", month: "short", day: "numeric" })}: ${cell.words ? plural(cell.words) : "no entry"}`} />)}
      </div>
      <figcaption className="heat-legend">Fewer words {[0, 1, 2, 3, 4].map((step) => <i key={step} className={`l${step}`} />)} More words</figcaption>
    </figure>
  );
}

export function WordBars({ activity, today, count = 30 }: { activity: Activity; today: string; count?: number }) {
  const days = lastDays(activity, today, count);
  const max = Math.max(...days.map((entry) => entry.words), 1);
  const average = averageWritten(days);
  return (
    <figure className="bars-figure">
      <div className="bars" role="img" aria-label={`Words per day over the last ${count} days, average ${average} on days written`}>
        {average > 0 && <span className="avg" style={{ bottom: `${(average / max) * 100}%` }}><em>avg {average}</em></span>}
        {days.map((entry) => <i key={entry.date} title={`${day(entry.date, { month: "short", day: "numeric" })}: ${plural(entry.words)}`} style={{ height: `${(entry.words / max) * 100}%` }} />)}
      </div>
      <figcaption className="axis"><span>{day(days[0].date, { month: "short", day: "numeric" })}</span><span>Today</span></figcaption>
    </figure>
  );
}

export function LifeWeeks({ weeks }: { weeks: number }) {
  return (
    <div className="life" role="img" aria-label={`${weeks.toLocaleString()} of 5,200 weeks lived`}>
      {Array.from({ length: 5200 }, (_, index) => <i key={index} className={index < weeks ? "is-on" : index === weeks ? "is-now" : undefined} />)}
    </div>
  );
}

type MoodItem = { name: string; short: string; average: number | null; days: number };

export function MoodBars({ label, items }: { label: string; items: MoodItem[] }) {
  const summary = items.map((item) => `${item.name} ${item.average === null ? "no ratings" : item.average.toFixed(1)}`).join(", ");
  return (
    <figure className="bars-figure">
      <div className="bars" role="img" aria-label={`${label}: ${summary}`}>
        {items.map((item) => <i key={item.name} title={item.average === null ? `${item.name}: no ratings` : `${item.name}: average ${item.average.toFixed(1)} (${MOOD_LABELS[Math.round(item.average) - 1]}) over ${item.days} ${item.days === 1 ? "day" : "days"}`} style={{ height: `${(item.average ?? 0) / 5 * 100}%` }} />)}
      </div>
      <figcaption className="bars-labels" style={{ gridTemplateColumns: `repeat(${items.length}, 1fr)` }}>
        {items.map((item) => <span key={item.name}>{item.short}<b>{item.average === null ? "–" : item.average.toFixed(1)}</b></span>)}
      </figcaption>
      <p className="note">1 Rough · 5 Great</p>
    </figure>
  );
}
