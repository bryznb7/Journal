import type { ReactNode } from "react";
import { WordBars, YearHeatmap } from "../../components/charts";
import { icons } from "../../components/icons";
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
  { title: "Visit the coast in spring", pct: 100 },
  { title: "Finish the pottery course", pct: 40 },
  { title: "Run a 10k", pct: 70 }
];

const SAMPLE_HOME_STATS = [
  { label: "Days written", value: "3", unit: " of 3", bar: 100 },
  { label: "Words this month", value: "1,240", note: "about 413 per entry" },
  { label: "Current streak", value: "12", unit: " days", note: "Written today" },
  { label: "Active goals", value: "2", note: "1 completed" }
];

const Frame = ({ children, className = "" }: { children: ReactNode; className?: string }) => (
  <div className={`landing-mock ${className}`} aria-hidden="true">
    <div className="landing-mock-bar"><i /><i /><i /></div>
    <div className="landing-mock-body">{children}</div>
  </div>
);

export function JournalMockup() {
  return (
    <Frame className="s-journal">
      <div className="paper">
        <div className="prompt"><span>Today’s prompt</span>{SAMPLE_PROMPT}</div>
        <p className="landing-paper-text">{SAMPLE_BODY}</p>
        <div className="paper-foot"><span>{SAMPLE_WORDS} words</span><span className="saved">{icons.check}Saved</span></div>
      </div>
    </Frame>
  );
}

export function MemoriesMockup() {
  return (
    <Frame className="s-memories">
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
    <Frame className="s-thoughts">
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
    <Frame className="s-wishlist">
      <div className="card landing-wish">
        {SAMPLE_WISHES.map(({ title, pct }) => (
          <div key={title} className="landing-wish-row">
            <span className={`landing-check${pct === 100 ? " is-done" : ""}`}>{pct === 100 && icons.check}</span>
            <span className="ellipsis">{title}</span>
            <span className="progress"><span className="bar"><i style={{ width: `${pct}%` }} /></span>{`${pct}%`}</span>
          </div>
        ))}
      </div>
    </Frame>
  );
}

export function HomeMockup() {
  return (
    <Frame className="s-home">
      <div className="card strip">
        {SAMPLE_HOME_STATS.map(({ label, value, unit, note, bar }) => (
          <div key={label}>
            <span className="label">{label}</span>
            <strong>{value}{unit && <small>{unit}</small>}</strong>
            {note && <span className="note">{note}</span>}
            {bar !== undefined && <span className="bar"><i style={{ width: `${bar}%` }} /></span>}
          </div>
        ))}
      </div>
      <div className="card"><p className="card-title"><span className="mark">{icons.journal}</span>A year of pages</p><YearHeatmap activity={SAMPLE_ACTIVITY} today={SAMPLE_TODAY} /></div>
      <div className="card"><p className="card-title"><span className="mark">{icons.calendar}</span>Words per day</p><WordBars activity={SAMPLE_ACTIVITY} today={SAMPLE_TODAY} /></div>
    </Frame>
  );
}
