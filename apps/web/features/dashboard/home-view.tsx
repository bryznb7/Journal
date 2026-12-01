import Link from "next/link";
import type { ReactNode } from "react";
import { LifeWeeks, YearHeatmap } from "../../components/charts";
import { icons, type Section } from "../../components/icons";
import { StatusPill } from "../../components/status-pill";
import { dashboardStats, reviewYear, streakNote, weeklySummary } from "../../lib/dashboard-stats";
import { lifeWeeks } from "../../lib/dates";
import { memoryHref, onThisDayLabel } from "../../lib/memories";
import { thoughtLabel } from "../../lib/search";
import type { Dashboard, MemoryItem, WishlistItem } from "../../lib/types";
import { goalStatus, goalsInProgress } from "../../lib/wishlist";
import { markdownToPlain } from "../../lib/markdown";

export type Model = {
  today: string; name: string; greeting: string; startedToday: boolean;
  dashboard: Dashboard; memories: MemoryItem[] | null; goals: WishlistItem[] | null;
};

const dayLabel = (date: string, options: Intl.DateTimeFormatOptions) => new Date(`${date}T12:00:00`).toLocaleDateString(undefined, options);

function WeekDays({ today, week }: { today: string; week: { date: string; words: number }[] }) {
  return (
    <ol className="day-strip" aria-label="Last 7 days">
      {week.map((day) => (
        <li key={day.date}>
          <Link href={`/journal/${day.date}`} className={`day-mark${day.words ? " is-written" : ""}${day.date === today ? " is-today" : ""}`}
            aria-label={`${dayLabel(day.date, { weekday: "long", month: "long", day: "numeric" })}${day.words ? `, ${day.words.toLocaleString()} ${day.words === 1 ? "word" : "words"}` : ", not written"}`}>
            <span className="day-name">{dayLabel(day.date, { weekday: "short" })}</span>
            <span className="day-number">{dayLabel(day.date, { day: "numeric" })}</span>
            <span className="day-dot" aria-hidden="true" />
          </Link>
        </li>
      ))}
    </ol>
  );
}

function Goals({ m }: { m: Model }) {
  if (!m.goals) return null;
  const list = goalsInProgress(m.goals, m.today).slice(0, 4);
  if (!list.length) return <p className="note">No goals in progress. <Link href="/wishlist">Add a goal</Link> when you’re ready.</p>;
  return (
    <ul className="home-list">
      {list.map((goal) => (
        <li key={goal.id} className="home-goal">
          <span className="goal-box" aria-hidden="true" />
          <Link className="home-row" href="/wishlist"><span className="home-ellipsis">{goal.title}</span></Link>
          <span className="goal-meta">{`${goal.progress}% · due ${dayLabel(goal.endsOn, { month: "short", day: "numeric" })}`}</span>
          <StatusPill status={goalStatus(goal, m.today)} />
        </li>
      ))}
    </ul>
  );
}

function Thoughts({ m }: { m: Model }) {
  const list = m.dashboard.recentThoughts.slice(0, 4);
  if (!list.length) return <p className="note">Your next idea can start here. <Link href="/thoughts/new">New thought</Link></p>;
  return (
    <ul className="home-list">
      {list.map((thought) => (
        <li key={thought.id}><Link className="home-row" href={`/thoughts/${thought.id}`}><span className="chip">{thought.typeName ?? "Thought"}</span><span className="home-ellipsis">{thoughtLabel(thought)}</span></Link></li>
      ))}
    </ul>
  );
}

function Memory({ m }: { m: Model }) {
  const first = m.memories?.[0];
  if (!first) return <p className="note">Nothing from this day in earlier years yet. Today’s entry will be here next year.</p>;
  return (
    <Link className="home-memory" href={memoryHref(first)}>
      <span className="home-quote">{first.kind === "journal" ? markdownToPlain(first.excerpt) : thoughtLabel({ title: first.title, content: markdownToPlain(first.excerpt) })}</span>
      <span className="note">{onThisDayLabel(first.occurredOn, m.today)}</span>
    </Link>
  );
}

// One part of the facing page: a tabbed heading, a quiet link and its content. No box around it.
function Part({ id, title, section, link, children }: { id: string; title: string; section: Section; link: { href: string; label: string }; children: ReactNode }) {
  return (
    <section className="home-part" data-section={section} aria-labelledby={id}>
      <div className="home-part-head">
        <h3 id={id}><span className="tab" aria-hidden="true" />{title}</h3>
        <Link className="home-link" href={link.href}>{link.label} {icons.right}</Link>
      </div>
      {children}
    </section>
  );
}

// Home is an open planner: today's page on the left (the editor slot) and the week told in words on the right,
// then "Your year" below. The editor is passed in so this view stays a plain render.
export function HomeView({ m, editor }: { m: Model; editor?: ReactNode }) {
  const d = m.dashboard;
  const x = dashboardStats(d.activity, m.today);
  const lived = d.birthDate ? lifeWeeks(d.birthDate, m.today) : null;
  return (
    <div className="planner">
      <div className="spread">
        <section className="spread-page spread-today" data-section="journal" aria-labelledby="home-today">
          <header className="spread-head">
            <h2 id="home-today">{dayLabel(m.today, { weekday: "long" })}</h2>
            <span className="spread-date">{dayLabel(m.today, { month: "long", day: "numeric" })}</span>
          </header>
          {editor}
        </section>
        <section className="spread-page spread-week" aria-labelledby="home-week">
          <header className="spread-week-head">
            <h2 id="home-week" className="home-greeting">{`${m.greeting}, ${m.name}`}</h2>
            <p className="week-sentence">{weeklySummary(x)}</p>
            <p className="week-streak"><span className="streak-mark" aria-hidden="true">{icons.flame}</span>{d.streak.count > 1 && !m.startedToday ? `${d.streak.count} days in a row. ` : ""}{streakNote(d.streak.count, m.startedToday)}</p>
          </header>
          <WeekDays today={m.today} week={x.week} />
          <Link className="home-link week-link" href="/week">Review your week {icons.right}</Link>
          {m.memories && <Part id="home-memory" title="On this day" section="memories" link={{ href: "/memories", label: "All memories" }}><Memory m={m} /></Part>}
          <Part id="home-goals" title="Goals" section="wishlist" link={{ href: "/wishlist", label: "Open wishlist" }}><Goals m={m} /></Part>
          <Part id="home-thoughts" title="Latest thoughts" section="thoughts" link={{ href: "/thoughts", label: "See all" }}><Thoughts m={m} /></Part>
        </section>
      </div>
      <section className="sheet year-sheet" aria-labelledby="home-year">
        <div className="home-part-head">
          <h2 id="home-year">Your year</h2>
          <Link className="home-link" href={`/year/${reviewYear(m.today)}`}>Year in review {icons.right}</Link>
        </div>
        <p className="note">{x.entriesThisYear === 1 ? "1 page so far this year." : `${x.entriesThisYear.toLocaleString()} pages so far this year.`} Every one is a page you can reread.</p>
        <YearHeatmap activity={d.activity} today={m.today} />
        <section className="life-part" aria-labelledby="home-life">
          <h3 id="home-life">Life in weeks</h3>
          {lived !== null ? (
            <>
              <p className="note">{`${lived.toLocaleString()} of 5,200 weeks. Each square is one week; the bright one is this week, still being written.`}</p>
              <LifeWeeks weeks={lived} />
            </>
          ) : <p className="note">Add your birth date in <Link href="/settings">Settings</Link> to see your life in weeks.</p>}
        </section>
      </section>
    </div>
  );
}
