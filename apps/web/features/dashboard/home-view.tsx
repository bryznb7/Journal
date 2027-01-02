import Link from "next/link";
import type { CSSProperties, ReactNode } from "react";
import { icons, type Section } from "../../components/icons";
import { PageLink } from "../../components/page-link";
import { dayRange, localDateString, shortDay, weekdayOf } from "../../lib/dates";
import { dashboardStats, earlierDays, relativeDay, reviewYear, weeklySummary } from "../../lib/dashboard-stats";
import { markdownToPlain } from "../../lib/markdown";
import { memoryHref } from "../../lib/memories";
import { thoughtLabel } from "../../lib/search";
import type { Dashboard, MemoryItem, WishlistItem } from "../../lib/types";
import { goalsInProgress } from "../../lib/wishlist";
import styles from "./home-view.module.css";

type Model ={ today: string; dashboard: Dashboard; memories: MemoryItem[] | null; goals: WishlistItem[] | null };

const words = (count: number) => `${count.toLocaleString()} ${count === 1 ? "word" : "words"}`;
const weekend = (date: string) => ({ 0: styles.sun, 6: styles.sat })[new Date(`${date}T12:00:00`).getDay()];
const cx = (...names: (string | false | undefined)[]) => names.filter(Boolean).join(" ");
const yearsAgo = (date: string, today: string) => Number(today.slice(0, 4)) - Number(date.slice(0, 4));

function Part({ id, title, section, note, link, children }: {
  id: string; title: string; section: Section; note?: ReactNode; link?: { href: string; label: string }; children: ReactNode;
}) {
  return (
    <section className={styles.part} data-section={section} aria-labelledby={id}>
      <div className={styles.head}>
        <h2 id={id} className={styles.title}>{title}</h2>
        {note && <span className={styles.headNote}>{note}</span>}
        {link && <Link className={`plain ${styles.action} ${styles.headAction}`} href={link.href}>{link.label}{icons.right}</Link>}
      </div>
      {children}
    </section>
  );
}

function Week({ m }: { m: Model }) {
  const x = dashboardStats(m.dashboard.activity, m.today);
  return (
    <Part id="home-week" title="Last 7 days" section="journal" note={dayRange(x.week[0].date, m.today, m.today)}>
      <ol className={styles.week} aria-label="Last 7 days">
        {x.week.map((day) => (
          <li key={day.date}>
            <PageLink href={`/journal/${day.date}`} className={cx(styles.day, weekend(day.date), day.date === m.today && styles.today)} aria-current={day.date === m.today ? "date" : undefined}>
              <span className={styles.dayName}>{weekdayOf(day.date, "short")}</span>
              <span className={styles.dayNum}>{` ${Number(day.date.slice(8))}`}</span>
              <span className="visually-hidden">{day.words ? `, ${words(day.words)}` : ", not written"}</span>
              {day.words ? <span className={styles.dayWords} aria-hidden="true">{day.words.toLocaleString()}</span> : <span className={styles.dayDash} />}
            </PageLink>
          </li>
        ))}
      </ol>
      <p className={styles.weekUnit} aria-hidden="true">Words written each day</p>
      <p className={styles.summary}>{weeklySummary(x)}</p>
      <Link className={`plain ${styles.action}`} href="/week">Review your week{icons.right}</Link>
    </Part>
  );
}

function Memory({ m }: { m: Model }) {
  if (!m.memories) return null;
  const [first, also] = m.memories;
  const link = { href: "/memories", label: "All memories" };
  if (!first) {
    return (
      <Part id="home-memory" title="On this day" section="memories" link={link}>
        <p className={styles.note}>Nothing from this day in earlier years yet. Today’s entry will be here next year.</p>
      </Part>
    );
  }
  const years = yearsAgo(first.occurredOn, m.today);
  return (
    <Part id="home-memory" title={years === 1 ? "A year ago today" : `${years} years ago today`} section="memories" note={shortDay(first.occurredOn, m.today)} link={link}>
      <blockquote className={styles.quote}>{first.kind === "journal" ? markdownToPlain(first.excerpt) : thoughtLabel({ title: first.title, content: markdownToPlain(first.excerpt) })}</blockquote>
      <div className={styles.actions}>
        <Link className={`plain ${styles.action}`} href={memoryHref(first)}>{first.kind === "journal" ? "Open that day" : "Open that thought"}{icons.right}</Link>
        {also && <Link className={`plain ${styles.action}`} href={memoryHref(also)}>{`Also on this day in ${also.occurredOn.slice(0, 4)}`}{icons.right}</Link>}
      </div>
    </Part>
  );
}

function Earlier({ m }: { m: Model }) {
  const { written, open } = earlierDays(m.dashboard.activity, m.today);
  return (
    <Part id="home-earlier" title="Earlier days" section="journal">
      {!written.length ? <p className={styles.note}>Your earlier pages gather here once you have written a few.</p> : (
        <ul className={styles.pile}>
          {written.map((day) => (
            <li key={day.date}>
              <PageLink href={`/journal/${day.date}`} className={styles.pastRow}>
                <span className={cx(styles.pastNumeral, weekend(day.date))} aria-hidden="true">{Number(day.date.slice(8))}</span>
                <span className={styles.pastDay}>{weekdayOf(day.date)}<span className={styles.pastDate}>{` ${shortDay(day.date, m.today)}`}</span></span>
                <span className={styles.pastWords}>{words(day.words)}</span>
              </PageLink>
            </li>
          ))}
          {open.map((date) => (
            <li key={date}>
              <PageLink href={`/journal/${date}`} className={styles.openRow}>
                <span className={styles.openDate}>{`${weekdayOf(date, "short")} ${Number(date.slice(8))}`}</span>
                <span className={styles.openText}>Add a few lines</span>
                {icons.plus}
              </PageLink>
            </li>
          ))}
        </ul>
      )}
    </Part>
  );
}

const ends = (goal: WishlistItem, today: string) => `${goal.endsOn < today ? "Ended" : "Ends"} ${shortDay(goal.endsOn, today)}`;

function Goals({ m }: { m: Model }) {
  if (!m.goals) return null;
  const list = goalsInProgress(m.goals).slice(0, 3);
  if (!list.length) return <p className={styles.note}>No goals in progress. <PageLink href="/wishlist">Add a goal</PageLink> when you’re ready.</p>;
  return (
    <ul className={styles.goals}>
      {list.map((goal) => (
        <li key={goal.id}>
          <PageLink className={styles.goal} href="/wishlist">
            <span className={styles.goalTop}><span className={styles.goalTitle}>{goal.title}</span><span className={styles.percent}>{`${goal.progress}%`}</span></span>
            <span className={styles.bar} aria-hidden="true"><span className={styles.barFill} style={{ "--progress": `${Math.min(100, Math.max(0, goal.progress))}%` } as CSSProperties} /></span>
            {goal.endsOn && <span className={styles.goalEnd}>{ends(goal, m.today)}</span>}
          </PageLink>
        </li>
      ))}
    </ul>
  );
}

function Thoughts({ m }: { m: Model }) {
  const list = m.dashboard.recentThoughts.slice(0, 3);
  if (!list.length) return <p className={styles.note}>Your next idea can start here. <Link href="/thoughts/new">New thought</Link></p>;
  return (
    <ul className={styles.thoughts}>
      {list.map((thought) => (
        <li key={thought.id}>
          <Link className={styles.thought} href={`/thoughts/${thought.id}`}>
            <span className={styles.thoughtTitle}>{thoughtLabel(thought)}</span>
            <span className={styles.thoughtMeta}>{thought.typeName || "Thought"}{thought.createdAt && <span className={styles.when}>{relativeDay(localDateString(new Date(thought.createdAt)), m.today)}</span>}</span>
          </Link>
        </li>
      ))}
    </ul>
  );
}

export function HomeView({ m, editor, waiting }: { m: Model | null; editor?: ReactNode; waiting?: ReactNode }) {
  return (
    <div className={styles.home}>
      <div className={styles.grid}>
        <div className={styles.slot}>{editor}</div>
        {m ? <Parts m={m} /> : waiting && <div className={`panel ${styles.rail} ${styles.waiting}`}>{waiting}</div>}
      </div>
    </div>
  );
}

const guide: [Section, string, string, string][] = [
  ["journal", "/journal", "Journal", "A page for every day"],
  ["thoughts", "/thoughts", "Thoughts", "Small ideas, any time"],
  ["memories", "/memories", "Memories", "Your pages come back a year later"],
  ["wishlist", "/wishlist", "Goals", "Things you want to do"]
];

export function isNewcomer(dashboard: Dashboard): boolean {
  const { active, completed, dropped } = dashboard.wishlist;
  return !dashboard.activity.some((day) => day.words > 0) && dashboard.recentThoughts.length === 0 && active + completed + dropped === 0;
}

function Guide() {
  return (
    <div className={`panel ${styles.rail}`}>
      <section className={styles.part} data-section="home" aria-labelledby="home-guide">
        <div className={styles.head}><h2 id="home-guide" className={styles.title}>What’s in Nowment</h2></div>
        <p className={styles.note}>Start with today’s page. These are the other places you can go.</p>
        <ul className={styles.guide}>
          {guide.map(([section, href, name, text]) => (
            <li key={href} data-section={section}>
              <Link className={styles.guideRow} href={href}>
                <span className={styles.guideIcon}>{icons[section]}</span>
                <span className={styles.guideText}><strong>{name}</strong><span>{text}</span></span>
                {icons.right}
              </Link>
            </li>
          ))}
        </ul>
      </section>
    </div>
  );
}

function Parts({ m }: { m: Model }) {
  if (isNewcomer(m.dashboard)) return <Guide />;
  const pages = dashboardStats(m.dashboard.activity, m.today).entriesThisYear;
  return (
    <>
        <div className={`panel ${styles.rail}`}>
          <Week m={m} />
          <Memory m={m} />
          <Earlier m={m} />
        </div>
        <div className={`panel ${styles.below}`}>
          <Part id="home-goals" title="Goals" section="wishlist" link={{ href: "/wishlist", label: "All goals" }}><Goals m={m} /></Part>
          <Part id="home-thoughts" title="Latest thoughts" section="thoughts" link={{ href: "/thoughts", label: "See all" }}><Thoughts m={m} /></Part>
          <section className={styles.year} data-section="home" aria-labelledby="home-year">
            <h2 id="home-year" className={styles.title}>Your year</h2>
            <p className={styles.note}>{pages === 1 ? "1 page so far this year." : `${pages.toLocaleString()} pages so far this year.`}</p>
            <Link className={`plain ${styles.action}`} href={`/year/${reviewYear(m.today)}`}>Year in review{icons.right}</Link>
          </section>
        </div>
    </>
  );
}
