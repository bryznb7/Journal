import Link from "next/link";
import type { ReactNode } from "react";
import { LifeWeeks, WordBars, YearHeatmap } from "../../components/charts";
import { icons, sectionIcon, type Section } from "../../components/icons";
import { StatusPill } from "../../components/status-pill";
import { lastDays } from "../../lib/activity";
import { changeNote, dashboardStats, reviewYear, streakNote, weeklySummary } from "../../lib/dashboard-stats";
import { lifeWeeks } from "../../lib/dates";
import { memoryHref, onThisDayLabel } from "../../lib/memories";
import { weekdayName } from "../../lib/review";
import { thoughtLabel } from "../../lib/search";
import type { Dashboard, MemoryItem, WishlistItem } from "../../lib/types";
import { goalStatus, goalsInProgress } from "../../lib/wishlist";
import { markdownToPlain } from "../../lib/markdown";

export type Model = {
  today: string; name: string; greeting: string; prompt: string; startedToday: boolean; onNewPrompt: () => void;
  dashboard: Dashboard; memories: MemoryItem[] | null; goals: WishlistItem[] | null;
};

const dayLabel = (date: string, options: Intl.DateTimeFormatOptions) => new Date(`${date}T12:00:00`).toLocaleDateString(undefined, options);

function PromptCard({ m, fresh }: { m: Model; fresh: boolean }) {
  return (
    <section className="dx-prompt prompt-card" aria-label="Today’s prompt">
      <p className="dx-label">{fresh ? "A fresh page is waiting" : "Today’s prompt"}</p>
      <p className="dx-prompt-text prompt-text" aria-live="polite">{m.prompt}</p>
      <div className="dx-actions">
        <Link className="button-link primary" href={`/journal/${m.today}`}>{m.startedToday ? "Keep writing" : "Start today’s entry"}</Link>
        {!m.startedToday && <button type="button" className="ghost" onClick={m.onNewPrompt}>Different prompt</button>}
        <Link className="dx-quiet" href="/thoughts/new">{icons.plus} Capture a thought</Link>
      </div>
    </section>
  );
}

function WeekDays({ today, week }: { today: string; week: { date: string; words: number }[] }) {
  return (
    <ol className="dx-week" aria-label="Last 7 days">
      {week.map((day) => (
        <li key={day.date}>
          <Link href={`/journal/${day.date}`} className={`dx-day${day.words ? " is-written" : ""}${day.date === today ? " is-today" : ""}`}
            aria-label={`${dayLabel(day.date, { weekday: "long", month: "long", day: "numeric" })}${day.words ? `, ${day.words.toLocaleString()} ${day.words === 1 ? "word" : "words"}` : ", not written"}`}>
            <span className="dx-day-name">{dayLabel(day.date, { weekday: "short" })}</span>
            <span className="dx-day-dot" aria-hidden="true">{day.words ? icons.check : null}</span>
          </Link>
        </li>
      ))}
    </ol>
  );
}

function Stat({ label, value, unit, note, children }: { label: string; value: string | number; unit?: string; note: string; children?: ReactNode }) {
  return (
    <div className="dx-stat">
      <p className="dx-label">{label}</p>
      <p className="dx-value">{typeof value === "number" ? value.toLocaleString() : value}{unit && <small>{` ${unit}`}</small>}</p>
      {children}
      <p className="dx-note">{note}</p>
    </div>
  );
}

function Spark({ days }: { days: { date: string; words: number }[] }) {
  const max = Math.max(1, ...days.map((day) => day.words));
  return (
    <span className="dx-spark" aria-hidden="true">
      {days.map((day, i) => <i key={day.date} className={i === days.length - 1 ? "is-last" : ""} style={{ height: `${Math.max(6, (day.words / max) * 100)}%` }} />)}
    </span>
  );
}

function Goals({ m }: { m: Model }) {
  if (!m.goals) return null;
  const list = goalsInProgress(m.goals, m.today).slice(0, 4);
  if (!list.length) return <p className="dx-note">No goals in progress. <Link href="/wishlist">Add a goal</Link> when you’re ready.</p>;
  return (
    <ul className="dx-list">
      {list.map((goal) => (
        <li key={goal.id} className="dx-goal">
          <div className="dx-goal-top">
            <Link className="dx-row" href="/wishlist"><span className="dx-ellipsis">{goal.title}</span></Link>
            <StatusPill status={goalStatus(goal, m.today)} />
          </div>
          <div className="dx-meter" role="img" aria-label={`${goal.progress}% done`}><i style={{ width: `${goal.progress}%` }} /></div>
          <p className="dx-note">{`${goal.progress}% · due ${dayLabel(goal.endsOn, { month: "short", day: "numeric" })}`}</p>
        </li>
      ))}
    </ul>
  );
}

function Thoughts({ m }: { m: Model }) {
  const list = m.dashboard.recentThoughts.slice(0, 4);
  if (!list.length) return <p className="dx-note">Your next idea can start here.</p>;
  return (
    <ul className="dx-list">
      {list.map((thought) => (
        <li key={thought.id}><Link className="dx-row" href={`/thoughts/${thought.id}`}><span className="dx-tag">{thought.typeName ?? "Thought"}</span><span className="dx-ellipsis">{thoughtLabel(thought)}</span></Link></li>
      ))}
    </ul>
  );
}

function Memory({ m }: { m: Model }) {
  const first = m.memories?.[0];
  if (!first) return <p className="dx-note">Nothing from this day in earlier years yet. Today’s entry will be here next year.</p>;
  return (
    <Link className="dx-memory" href={memoryHref(first)}>
      <span className="dx-label">{onThisDayLabel(first.occurredOn, m.today)}</span>
      <span className="dx-quote">{first.kind === "journal" ? markdownToPlain(first.excerpt) : thoughtLabel({ title: first.title, content: markdownToPlain(first.excerpt) })}</span>
    </Link>
  );
}

function Card({ id, title, icon, link, note, className = "", children }: { id: string; title: string; icon?: Section; link?: { href: string; label: string }; note?: string; className?: string; children: ReactNode }) {
  return (
    <section className={`dx-card ${className}`} aria-labelledby={id}>
      <div className="dx-card-head">
        <div className="dx-card-title">
          <h2 className="dx-h3" id={id}>{icon && <span className="dx-icon">{sectionIcon(icon)}</span>}{title}</h2>
          {note && <span className="dx-note">{note}</span>}
        </div>
        {link && <Link className="dx-link" href={link.href}>{link.label} {icons.right}</Link>}
      </div>
      {children}
    </section>
  );
}

export function HomeView({ m }: { m: Model }) {
  const d = m.dashboard;
  const x = dashboardStats(d.activity, m.today);
  const lived = d.birthDate ? lifeWeeks(d.birthDate, m.today) : null;
  return (
    <div className="dx dx-b dx-d">
      <div className="dx-grid">
        <div className="dx-span-8 dx-today">
          <header className="dx-greeting">
            <p className="dx-eyebrow">{dayLabel(m.today, { weekday: "long", month: "long", day: "numeric" })}</p>
            <p className="home-greeting">{`${m.greeting}, ${m.name}`}</p>
          </header>
          <p className="dx-summary">{weeklySummary(x)}</p>
          <PromptCard m={m} fresh={x.weekWords === 0 && d.streak.count === 0} />
        </div>
        <section className="dx-card dx-span-4 dx-streak" aria-labelledby="dx-streak">
          <h2 className="dx-h3" id="dx-streak">Writing streak</h2>
          <p className="dx-big"><span className="dx-flame">{icons.flame}</span><span>{d.streak.count}</span><small>{d.streak.count === 1 ? "day" : "days"}</small></p>
          <p className="dx-note">{streakNote(d.streak.count, m.startedToday)}</p>
          <WeekDays today={m.today} week={x.week} />
          <Link className="dx-link" href="/week">Review your week {icons.right}</Link>
        </section>

        <section className="dx-card dx-span-12 dx-kpis" aria-label="At a glance">
          <Stat label="Days written" value={d.month.daysWritten} unit={`of ${d.month.elapsedDays}`} note={`This month · ${d.month.completionPercent}%`}>
            <div className="dx-meter"><i style={{ width: `${d.month.completionPercent}%` }} /></div>
          </Stat>
          <Stat label="Words, last 14 days" value={x.words14} note={changeNote(x)}><Spark days={lastDays(d.activity, m.today, 14)} /></Stat>
          {x.typicalEntry === null
            ? <Stat label="Typical entry" value="—" note="Write a few entries to see a pattern" />
            : <Stat label="Typical entry" value={x.typicalEntry} unit="words" note={`You write most on ${weekdayName(x.bestWeekday ?? 0)}s`} />}
          <Stat label="Entries this year" value={x.entriesThisYear} note="Every one is a page you can reread" />
        </section>

        <Card id="dx-year" title="A year of pages" icon="journal" className="dx-span-8" link={{ href: `/year/${reviewYear(m.today)}`, label: "Year in review" }}>
          <YearHeatmap activity={d.activity} today={m.today} />
        </Card>
        {m.memories && <Card id="dx-memories" title="On this day" icon="memories" className="dx-span-4" link={{ href: "/memories", label: "All memories" }}><Memory m={m} /></Card>}

        <Card id="dx-words" title="Words per day" icon="journal" className="dx-span-8" link={{ href: "/week", label: "Week in review" }}>
          <WordBars activity={d.activity} today={m.today} />
        </Card>
        <Card id="dx-goals" title="Goals in progress" icon="wishlist" className="dx-span-4" note={`${d.wishlist.active} active · ${d.wishlist.completed} completed`} link={{ href: "/wishlist", label: "Open wishlist" }}><Goals m={m} /></Card>

        <Card id="dx-thoughts" title="Recent thoughts" icon="thoughts" className="dx-span-4" link={{ href: "/thoughts", label: "See all" }}><Thoughts m={m} /></Card>
        <Card id="dx-life" title="Life in weeks" className="dx-span-8 dx-life" note={lived !== null ? `${lived.toLocaleString()} of 5,200 weeks` : undefined}>
          {lived !== null ? (
            <>
              <LifeWeeks weeks={lived} />
              <p className="dx-note">Each square is one week. The bright one is this week, and it’s still being written.</p>
            </>
          ) : <p className="dx-note">Add your birth date in <Link href="/settings">Settings</Link> to see your life in weeks.</p>}
        </Card>
      </div>
    </div>
  );
}
