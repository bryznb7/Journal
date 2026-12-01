import type { ReactNode } from "react";
import { YearHeatmap } from "../../components/charts";
import { icons } from "../../components/icons";
import { StatusPill } from "../../components/status-pill";
import { addDays } from "../../lib/activity";
import type { Dashboard } from "../../lib/types";

// Static, aria-hidden previews of the Open Planner screens. Every sample value is invented and makes no claim.
export const SAMPLE_TODAY = "2026-11-03";
const SAMPLE_LEVEL_WORDS = [0, 60, 180, 320, 640];
export const SAMPLE_ACTIVITY: Dashboard["activity"] = Array.from({ length: 367 }, (_, i) => {
  const r = (Math.imul(i + 1, 2654435761) >>> 0) / 2 ** 32;
  const level = Math.floor(Math.min(Math.max((r - 0.28) / 0.72, 0), 0.999) * 4);
  return { date: addDays(SAMPLE_TODAY, i - 366), words: r < 0.28 && i < 355 ? 0 : SAMPLE_LEVEL_WORDS[1 + level] };
});

const SAMPLE_PROMPT = "What is one small thing you want to remember about today?";
const SAMPLE_BODY = "The market was quiet this morning. I walked home the long way and noticed the plane trees had finally turned. Writing it down now so I remember how calm it felt.";

const SAMPLE_SPREAD = {
  weekday: "Tuesday", date: "November 3", another: "Another question", words: "31 words", saved: "Saved", open: "Open full page",
  greeting: "Good evening, Sam", summary: "You wrote on 5 of the last 7 days, 1,240 words in all, and your longest entry was on Sunday.",
  streak: "12 days in a row. Write today to make it 13.",
  days: [["Wed", "28", true], ["Thu", "29", true], ["Fri", "30", false], ["Sat", "31", true], ["Sun", "1", true], ["Mon", "2", true], ["Tue", "3", false]] as const,
  memoryTitle: "On this day", memory: "Started the new notebook today. Three pages in, and I already like the habit.", memoryWhen: "One year ago",
  goalsTitle: "Goals", thoughtsTitle: "Latest thoughts"
};

const SAMPLE_MEMORIES = [
  { when: "One year ago", day: "Monday, November 3", text: "Started the new notebook today. Three pages in, and I already like the habit." },
  { when: "2 years ago", day: "Sunday, November 3", text: "Long walk, bad coffee, good conversation. Nothing happened, and that was nice." }
];

const SAMPLE_THOUGHTS = [
  { chip: "chip-0", type: "Idea", title: "A weekly walk with no phone", excerpt: "Start small: one hour on Sunday, same route, and see what I notice.", date: "2 Nov" },
  { chip: "chip-1", type: "Question", title: "Ask about the evening class", excerpt: "Is there a beginner group? Check the days before the term starts.", date: "2 Nov" },
  { chip: "chip-2", type: "To read", title: "Book to read next", excerpt: "The one my sister mentioned, about keeping a commonplace book.", date: "2 Nov" }
];

const SAMPLE_WISHES = [
  { title: "Visit the coast in spring", pct: 100, status: { label: "Completed", tone: "ok" } },
  { title: "Finish the pottery course", pct: 40, status: { label: "Behind", tone: "warn" } },
  { title: "Run a 10k", pct: 70, status: { label: "On track", tone: "ok" } }
] as const;

const SAMPLE_YEAR = {
  title: "Your year", link: "Year in review", pages: "212 pages so far this year. Every one is a page you can reread.",
  story: "You wrote most on Sundays, and your longest run was 12 days in a row."
};

const Frame = ({ children, className = "" }: { children: ReactNode; className?: string }) => (
  <div className={`landing-mock ${className}`} aria-hidden="true">
    <div className="landing-mock-bar"><i /><i /><i /></div>
    <div className="landing-mock-body">{children}</div>
  </div>
);

// The hero (JournalMockup): Home as the open spread, today on the left and the week on the right.
export function JournalMockup() {
  const s = SAMPLE_SPREAD;
  return (
    <Frame className="landing-spread">
      <div className="spread">
        <div className="spread-page spread-today" data-section="journal">
          <div className="spread-head"><p className="spread-title">{s.weekday}</p><span className="spread-date">{s.date}</span></div>
          <div className="day-editor landing-day">
            <div className="prompt-card"><p className="prompt-text">{SAMPLE_PROMPT}</p><span className="landing-quiet">{s.another}</span></div>
            <p className="landing-ruled">{SAMPLE_BODY}</p>
            <div className="paper-foot"><span>{s.words}</span><span className="saved">{icons.check}{s.saved}</span><span className="landing-quiet">{s.open}</span></div>
          </div>
        </div>
        <div className="spread-page spread-week landing-week">
          <p className="home-greeting">{s.greeting}</p>
          <p className="week-sentence">{s.summary}</p>
          <p className="week-streak"><span className="streak-mark">{icons.flame}</span>{s.streak}</p>
          <ol className="day-strip">{s.days.map(([name, number, written]) => <li key={name}><span className={`day-mark${written ? " written" : ""}${name === "Tue" ? " today" : ""}`}><span className="day-name">{name}</span><span className="day-number">{number}</span><span className="day-dot" /></span></li>)}</ol>
          <div className="home-part" data-section="memories"><p className="landing-part-title"><span className="tab" />{s.memoryTitle}</p><p className="home-quote">{s.memory}</p><span className="note">{s.memoryWhen}</span></div>
          <div className="home-part" data-section="wishlist"><p className="landing-part-title"><span className="tab" />{s.goalsTitle}</p>
            {SAMPLE_WISHES.filter(({ pct }) => pct !== 100).map(({ title, pct, status }) => <div key={title} className="home-goal"><span className="goal-box" /><span className="home-ellipsis">{title}</span><span className="goal-meta">{`${pct}%`}</span><StatusPill status={status} /></div>)}
          </div>
        </div>
      </div>
    </Frame>
  );
}

export function MemoriesMockup() {
  return (
    <Frame>
      <div className="landing-memories">
        {SAMPLE_MEMORIES.map(({ when, day, text }) => (
          <div key={when} className="sheet landing-memory-day">
            <span className="landing-when">{when}</span>
            <p className="landing-day-title">{day}</p>
            <p className="landing-memory-text">{text}</p>
          </div>
        ))}
      </div>
    </Frame>
  );
}

export function ThoughtsMockup() {
  return (
    <Frame>
      <div className="sheet landing-rows">
        {SAMPLE_THOUGHTS.map(({ chip, type, title, excerpt, date }) => (
          <div key={title} className="landing-row">
            <div><strong className="landing-row-title">{title}</strong><p className="landing-thought-excerpt">{excerpt}</p></div>
            <div className="landing-row-meta"><span className={`chip ${chip}`}>{type}</span><span className="note">{date}</span></div>
          </div>
        ))}
      </div>
    </Frame>
  );
}

export function WishlistMockup() {
  return (
    <Frame>
      <div className="sheet landing-rows landing-wish">
        {SAMPLE_WISHES.map(({ title, pct, status }) => (
          <div key={title} className="landing-wish-row">
            <span className={`landing-check${pct === 100 ? " done" : ""}`}>{pct === 100 && icons.check}</span>
            <span className="ellipsis">{title}</span>
            <span className="progress"><span className="bar"><i style={{ width: `${pct}%` }} /></span>{`${pct}%`}</span>
            <StatusPill status={status} />
          </div>
        ))}
      </div>
    </Frame>
  );
}

// Look back (HomeMockup): the Your year page, the heatmap with the year said in a sentence.
export function HomeMockup() {
  const y = SAMPLE_YEAR;
  return (
    <Frame className="landing-home">
      <div className="sheet landing-year">
        <div className="landing-year-head"><p className="landing-part-title">{y.title}</p><span className="landing-quiet">{y.link}</span></div>
        <p className="note">{y.pages}</p>
        <YearHeatmap activity={SAMPLE_ACTIVITY} today={SAMPLE_TODAY} />
        <p className="landing-year-story">{y.story}</p>
      </div>
    </Frame>
  );
}
