import type { ReactNode } from "react";
import { WordBars, YearHeatmap } from "../../components/charts";
import { icons } from "../../components/icons";
import { StatusPill } from "../../components/status-pill";
import { addDays } from "../../lib/activity";
import type { Dashboard } from "../../lib/types";

// Static, aria-hidden previews. Every sample value is invented and makes no claim.
export const SAMPLE_TODAY = "2026-11-03";
const SAMPLE_LEVEL_WORDS = [0, 60, 180, 320, 640];
export const SAMPLE_ACTIVITY: Dashboard["activity"] = Array.from({ length: 367 }, (_, i) => {
  const r = (Math.imul(i + 1, 2654435761) >>> 0) / 2 ** 32;
  const level = Math.floor(Math.min(Math.max((r - 0.28) / 0.72, 0), 0.999) * 4);
  return { date: addDays(SAMPLE_TODAY, i - 366), words: r < 0.28 && i < 355 ? 0 : SAMPLE_LEVEL_WORDS[1 + level] };
});

const SAMPLE_PROMPT = "What is one small thing you want to remember about today?";
const SAMPLE_BODY = "The market was quiet this morning. I walked home the long way and noticed the plane trees had finally turned. Writing it down now so I remember how calm it felt.";
const SAMPLE_WORDS = 31;

const SAMPLE_MEMORIES = [
  { when: "One year ago", text: "Started the new notebook today. Three pages in, and I already like the habit." },
  { when: "2 years ago", text: "Long walk, bad coffee, good conversation. Nothing happened, and that was nice." }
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

const SAMPLE_HOME_STATS = [
  { label: "Days written", value: "3", unit: " of 3", note: "This month · 100%", bar: 100 },
  { label: "Words, last 14 days", value: "1,240", note: "Up 18% on the week before" },
  { label: "Typical entry", value: "413", unit: " words", note: "You write most on Sundays" },
  { label: "Entries this year", value: "212", note: "Every one is a page you can reread" }
];

const Frame = ({ children, className = "" }: { children: ReactNode; className?: string }) => (
  <div className={`landing-mock ${className}`} aria-hidden="true">
    <div className="landing-mock-bar"><i /><i /><i /></div>
    <div className="landing-mock-body">{children}</div>
  </div>
);

export function JournalMockup() {
  return (
    <Frame>
      <div className="paper">
        <div className="prompt-card"><p className="dx-label">Today’s prompt</p><p className="prompt-text">{SAMPLE_PROMPT}</p></div>
        <p className="landing-paper-text">{SAMPLE_BODY}</p>
        <div className="paper-foot"><span>{SAMPLE_WORDS} words</span><span className="saved">{icons.check}Saved</span></div>
      </div>
    </Frame>
  );
}

export function MemoriesMockup() {
  return (
    <Frame>
      <div className="landing-memories">
        {SAMPLE_MEMORIES.map(({ when, text }) => (
          <div key={when} className="timeline-day">
            <div className="when">{when}</div>
            <div className="timeline-body"><div className="card memory"><p className="memory-text is-open">{text}</p></div></div>
          </div>
        ))}
      </div>
    </Frame>
  );
}

export function ThoughtsMockup() {
  return (
    <Frame>
      <div className="landing-thought-filters">{SAMPLE_THOUGHTS.map(({ chip, type }) => <span key={type} className={`chip ${chip}`}>{type}</span>)}</div>
      <div className="landing-thought-list">
        {SAMPLE_THOUGHTS.map(({ chip, type, title, excerpt, date }) => (
          <div key={title} className="card landing-thought-card">
            <div className="landing-thought-top"><span className={`chip ${chip}`}>{type}</span><span className="note">{date}</span></div>
            <strong className="landing-thought-title">{title}</strong>
            <p className="landing-thought-excerpt">{excerpt}</p>
          </div>
        ))}
      </div>
    </Frame>
  );
}

export function WishlistMockup() {
  return (
    <Frame>
      <div className="card landing-wish">
        {SAMPLE_WISHES.map(({ title, pct, status }) => (
          <div key={title} className="landing-wish-row">
            <span className={`landing-check${pct === 100 ? " is-done" : ""}`}>{pct === 100 && icons.check}</span>
            <span className="ellipsis">{title}</span>
            <span className="progress"><span className="bar"><i style={{ width: `${pct}%` }} /></span>{`${pct}%`}</span>
            <StatusPill status={status} />
          </div>
        ))}
      </div>
    </Frame>
  );
}

// Mirrors Home layout D; all of its sample text lives in SAMPLE_HOME.
const SAMPLE_HOME = {
  date: "Tuesday, November 3", greeting: "Good evening, Sam", summary: "You wrote on 5 of the last 7 days, 1,240 words in all, and your longest entry was on Sunday.",
  action: "Keep writing", streakLabel: "Writing streak", streak: "12", streakUnit: "days",
  week: [true, true, false, true, true, true, true]
};

export function HomeMockup() {
  return (
    <Frame className="landing-home">
      <div className="landing-home-top">
        <div className="landing-home-today">
          <p className="dx-eyebrow">{SAMPLE_HOME.date}</p>
          <p className="dx-h2">{SAMPLE_HOME.greeting}</p>
          <p className="dx-note">{SAMPLE_HOME.summary}</p>
          <div className="dx-prompt">
            <p className="dx-label">Today’s prompt</p>
            <p className="dx-prompt-text">{SAMPLE_PROMPT}</p>
            <div className="dx-actions"><span className="button-link primary">{SAMPLE_HOME.action}</span></div>
          </div>
        </div>
        <div className="dx-card landing-home-streak">
          <p className="dx-label">{SAMPLE_HOME.streakLabel}</p>
          <p className="dx-big"><span className="dx-flame">{icons.flame}</span><span>{SAMPLE_HOME.streak}</span><small>{SAMPLE_HOME.streakUnit}</small></p>
          <ol className="dx-week">{SAMPLE_HOME.week.map((on, i) => <li key={i}><span className={`dx-day${on ? " is-written" : ""}`}><span className="dx-day-dot">{on ? icons.check : null}</span></span></li>)}</ol>
        </div>
      </div>
      <div className="dx-card dx-kpis">
        {SAMPLE_HOME_STATS.map(({ label, value, unit, note, bar }) => (
          <div key={label} className="dx-stat">
            <p className="dx-label">{label}</p>
            <p className="dx-value">{value}{unit && <small>{unit}</small>}</p>
            {bar !== undefined && <div className="dx-meter"><i style={{ width: `${bar}%` }} /></div>}
            {note && <p className="dx-note">{note}</p>}
          </div>
        ))}
      </div>
      <div className="dx-card"><p className="dx-h3">A year of pages</p><YearHeatmap activity={SAMPLE_ACTIVITY} today={SAMPLE_TODAY} /></div>
      <div className="dx-card"><p className="dx-h3">Words per day</p><WordBars activity={SAMPLE_ACTIVITY} today={SAMPLE_TODAY} /></div>
      <div className="dx-card">
        <p className="dx-h3">Goals in progress</p>
        <ul className="dx-list">
          {SAMPLE_WISHES.filter(({ pct }) => pct !== 100).map(({ title, pct, status }) => (
            <li key={title} className="dx-goal">
              <div className="dx-goal-top"><span className="dx-row"><span className="dx-ellipsis">{title}</span></span><StatusPill status={status} /></div>
              <div className="dx-meter"><i style={{ width: `${pct}%` }} /></div>
            </li>
          ))}
        </ul>
      </div>
    </Frame>
  );
}
