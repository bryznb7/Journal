import type { CSSProperties, ReactNode } from "react";
import { icons, leafMark } from "../../components/icons";
import { calendarMonthDays } from "../../lib/dates";
import { HeroDate } from "./local-date";
import styles from "./mockups.module.css";

export const SAMPLE_TODAY = "2026-12-02";

const SAMPLE_HERO = {
  question: "What would make tomorrow gentler?",
  lines: [
    "Leaving my phone in the kitchen tonight, for a start.",
    "Packing lunch before bed so the morning has one less decision in it.",
    "And saying no to the Thursday call, kindly, because I keep agreeing to things I do not have room for.",
    "Tomorrow I want to walk to work the long way, past the bakery, and notice one small good thing before nine."
  ]
};

const SAMPLE_HOME = {
  name: "Alex", day: 2, weekday: "Wednesday", monthWeek: "December 2026 · Week 49", dayOfYear: "Day 336 of 365",
  question: "What surprised you today?",
  lines: [
    "The bus driver waited while I ran for it, then waved me on as if it were nothing.",
    "Mei sent a photo of the lemon tree with its first fruit at last.",
    "Soup from whatever was left in the fridge, and it was better than it had any right to be."
  ]
};

const SAMPLE_WEEK = [
  { iso: "2026-11-26", short: "Thu", day: 26, words: 36, weekend: "" },
  { iso: "2026-11-27", short: "Fri", day: 27, words: 32, weekend: "" },
  { iso: "2026-11-28", short: "Sat", day: 28, words: 62, weekend: "sat" },
  { iso: "2026-11-29", short: "Sun", day: 29, words: 44, weekend: "sun" },
  { iso: "2026-11-30", short: "Mon", day: 30, words: 64, weekend: "" },
  { iso: "2026-12-01", short: "Tue", day: 1, words: 0, weekend: "" },
  { iso: SAMPLE_TODAY, short: "Wed", day: 2, words: wordCount(SAMPLE_HOME.lines), weekend: "" }
];

const SAMPLE_EARLIER = [
  { day: 30, weekday: "Monday", words: 64, line: "Walked home the long way through the park.", weekend: "" },
  { day: 29, weekday: "Sunday", words: 44, line: "Slow morning, pancakes and the crossword.", weekend: "sun" },
  { day: 28, weekday: "Saturday", words: 62, line: "Sourdough attempt number four.", weekend: "sat" }
];

const SAMPLE_YEAR_AGO = { date: "2 Dec 2025", text: "First snow of the year. Walked to the bakery and back just to see the street go quiet." };

const SAMPLE_MEMORY = { year: 2024, when: "Monday · Two years ago", text: "Started the advent calendar Mei made. Day two was a tiny drawing of the cat." };

const SAMPLE_THOUGHTS = [
  { title: "Small good things", type: "Gratitude", mark: "markAmber", tags: [] as string[] },
  { title: "Weekend project", type: "Idea", mark: "markBlue", tags: ["home"] }
];

const SAMPLE_WISH = { title: "Run 5 km without stopping", progress: 80 };

const SAMPLE_WRITE_QUESTION = "What moment would you like to remember?";

const SAMPLE_LONG_PAGE = 44;

const SAMPLE_MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"].map((name, index) => {
  const days = calendarMonthDays(`2026-${String(index + 1).padStart(2, "0")}`);
  const cells = days.map(({ date, day }) => ({ date, words: sampleWords(date, index * 31 + day), future: date > SAMPLE_TODAY }));
  return { name, lead: (days[0].weekday + 6) % 7, cells, written: cells.filter((cell) => cell.words > 0).length };
});

const SAMPLE_NAV = [
  { key: "home", label: "Home", current: true },
  { key: "journal", label: "Journal", current: false },
  { key: "thoughts", label: "Thoughts", current: false },
  { key: "memories", label: "Memories", current: false },
  { key: "wishlist", label: "Wishlist", current: false }
] as const;

function wordCount(lines: string[]) {
  return lines.join(" ").split(/\s+/).length;
}

function sampleWords(date: string, index: number) {
  const fixed = SAMPLE_WEEK.find((day) => day.iso === date);
  if (fixed) return fixed.words;
  if (date > SAMPLE_TODAY) return 0;
  const r = (Math.imul(index + 7, 2654435761) >>> 0) / 2 ** 32;
  return r >= 0.75 ? 66 : r >= 0.4 ? 28 : 0;
}

function cx(...names: (string | false | undefined)[]) {
  return names.filter(Boolean).join(" ");
}

function weekendClass(weekend: string) {
  return weekend === "sat" ? styles.sat : weekend === "sun" ? styles.sun : undefined;
}

function weekSummary() {
  const written = SAMPLE_WEEK.filter((day) => day.words > 0);
  return `You wrote on ${written.length} of the last 7 days, ${written.reduce((sum, day) => sum + day.words, 0)} words in all.`;
}

const Example = () => <span className={styles.example}>Example</span>;

function WeekStrip() {
  return (
    <span className={styles.week}>
      {SAMPLE_WEEK.map((day) => (
        <span key={day.iso} className={cx(styles.weekDay, day.iso === SAMPLE_TODAY && styles.weekToday)}>
          <span className={styles.weekName}>{day.short}</span>
          <span className={cx(styles.weekNumber, weekendClass(day.weekend))}>{day.day}</span>
          <span className={styles.weekWords}>{day.words > 0 ? day.words : "–"}</span>
        </span>
      ))}
    </span>
  );
}

function Crop({ title, caption, className, children }: { title: string; caption: string; className?: string; children: ReactNode }) {
  return (
    <figure className={styles.cropFigure}>
      <div className={cx(styles.crop, className)} aria-hidden="true">
        <span className={styles.cropHead}>
          <span className={styles.cropTitle}>{title}</span>
          <Example />
        </span>
        {children}
      </div>
      <figcaption className={styles.caption}>{caption}</figcaption>
    </figure>
  );
}

export function HeroLeaf() {
  const words = wordCount(SAMPLE_HERO.lines);
  return (
    <figure className={styles.heroFigure}>
      <div className="leaf-stack" aria-hidden="true">
        <div className={cx("leaf leaf-perforated", styles.heroLeaf)}>
          <span className={styles.leafCorner}>
            <span className={styles.todayTag}>Today</span>
            <Example />
          </span>
          <HeroDate />
          <span className={styles.questionBlock}>
            <span className={styles.questionLabel}>Today’s question</span>
            <span className={styles.questionText}>{SAMPLE_HERO.question}</span>
          </span>
          <span className={styles.writing}>
            {SAMPLE_HERO.lines.map((line) => <span key={line} className={styles.writingLine}>{line}</span>)}
          </span>
          <span className={styles.leafFoot}>{`${words} words · Saved just now`}</span>
        </div>
      </div>
      <figcaption className={styles.caption}>Today’s page, dated today where you are. The writing is made up.</figcaption>
    </figure>
  );
}

export function HomeMockup() {
  const h = SAMPLE_HOME;
  return (
    <figure className={styles.screenFigure}>
      <div className={styles.screen} aria-hidden="true">
        <span className={styles.sidebar}>
          <span className={styles.screenBrand}>{leafMark}Dearo</span>
          <span className={styles.search}>{icons.search}<span className={styles.searchLabel}>Search</span><span className={styles.kbd}>Ctrl K</span></span>
          <span className={styles.navList}>
            {SAMPLE_NAV.map((item) => <span key={item.key} className={cx(styles.navItem, item.current && styles.navCurrent)}>{icons[item.key]}{item.label}</span>)}
          </span>
          <span className={styles.navGroup}>
            <span className={styles.groupTitle}>Reviews</span>
            <span className={styles.navItem}>{icons.calendar}This week</span>
            <span className={styles.navItem}>{icons.year}This year</span>
          </span>
          <span className={cx(styles.navGroup, styles.account)}>
            <span className={styles.navItem}>{icons.settings}Settings</span>
            <span className={styles.navItem}><span className={styles.avatar}>{h.name[0]}</span>{h.name}</span>
          </span>
        </span>
        <span className={styles.phoneBar}>
          <span className={styles.screenBrand}>{leafMark}Dearo</span>
          <span className={styles.phoneActions}>{icons.search}<span className={styles.avatar}>{h.name[0]}</span></span>
        </span>
        <span className={styles.screenMain}>
          <span className={cx("leaf leaf-perforated", styles.sLeaf)}>
            <span className={styles.leafCorner}>
              <span className={styles.todayTag}>Today</span>
              <span className={styles.muted}>{h.dayOfYear}</span>
            </span>
            <span className={cx(styles.dateRow, styles.sDateRow)}>
              <span className={cx(styles.numeral, styles.sNumeral)}>{h.day}</span>
              <span className={styles.dateMeta}>
                <span className={styles.weekday}>{h.weekday}</span>
                <span className={styles.muted}>{h.monthWeek}</span>
              </span>
            </span>
            <span className={styles.sQuestionRow}>
              <span className={styles.dateMeta}>
                <span className={styles.questionLabel}>Today’s question</span>
                <span className={styles.sQuestion}>{h.question}</span>
              </span>
              <span className={styles.sQuiet}>Another question</span>
            </span>
            <span className={styles.writing}>
              {h.lines.map((line) => <span key={line} className={cx(styles.writingLine, styles.sLine)}>{line}</span>)}
            </span>
            <span className={styles.leafFoot}>{`${wordCount(h.lines)} words · Saved just now`}</span>
          </span>
          <span className={cx("leaf", styles.rail)}>
            <span className={cx(styles.railPart, styles.railWeek)}>
              <span className={cx(styles.railTitle, styles.markRed)}>Last 7 days</span>
              <WeekStrip />
              <span className={styles.railText}>{weekSummary()}</span>
            </span>
            <span className={cx(styles.railPart, styles.railMemory)}>
              <span className={styles.railHead}>
                <span className={cx(styles.railTitle, styles.markAmber)}>A year ago today</span>
                <span className={styles.muted}>{SAMPLE_YEAR_AGO.date}</span>
              </span>
              <span className={styles.memoryText}>{SAMPLE_YEAR_AGO.text}</span>
            </span>
            <span className={cx(styles.railPart, styles.railEarlier)}>
              <span className={cx(styles.railTitle, styles.markRed)}>Earlier days</span>
              {SAMPLE_EARLIER.map((entry) => (
                <span key={entry.day} className={styles.pileRow}>
                  <span className={cx(styles.pileNumber, weekendClass(entry.weekend))}>{entry.day}</span>
                  <span className={styles.pileText}>
                    <span className={styles.pileMeta}><span>{entry.weekday}</span><span className={styles.muted}>{`${entry.words} words`}</span></span>
                    <span className={styles.pileLine}>{entry.line}</span>
                  </span>
                </span>
              ))}
            </span>
          </span>
        </span>
        <span className={styles.tabBar}>
          {SAMPLE_NAV.map((item) => <span key={item.key} className={cx(styles.tab, item.current && styles.tabCurrent)}>{icons[item.key]}{item.label}</span>)}
        </span>
      </div>
      <figcaption className={styles.caption}><Example />The Home screen. Alex and every line of writing are made up.</figcaption>
    </figure>
  );
}

export function WriteCrop() {
  return (
    <Crop title="Today" caption="Today’s page, with its question.">
      <span className={styles.questionLabel}>Today’s question</span>
      <span className={styles.cropQuestion}>{SAMPLE_WRITE_QUESTION}</span>
      <span className={styles.cropRule} />
      <span className={styles.cropRule} />
      <span className={styles.cropFoot}>Saved as you type</span>
    </Crop>
  );
}

export function KeepCrop() {
  return (
    <Crop title="Thoughts" caption="Two thoughts and a wish.">
      <span className={styles.rows}>
        {SAMPLE_THOUGHTS.map((thought) => (
          <span key={thought.title} className={styles.row}>
            <span className={styles.rowTitle}>{thought.title}</span>
            <span className={styles.rowMeta}>
              <span className={cx(styles.typeDot, styles[thought.mark])} />
              {thought.type}
              {thought.tags.map((tag) => <span key={tag} className={styles.tag}>{`#${tag}`}</span>)}
            </span>
          </span>
        ))}
        <span className={styles.row}>
          <span className={styles.wishTop}><span className={styles.rowTitle}>{SAMPLE_WISH.title}</span><span className={styles.percent}>{`${SAMPLE_WISH.progress}%`}</span></span>
          <span className={styles.track}><span className={styles.trackFill} style={{ "--progress": `${SAMPLE_WISH.progress}%` } as CSSProperties} /></span>
        </span>
      </span>
    </Crop>
  );
}

export function RememberCrop() {
  return (
    <Crop title="Memories" caption="What you wrote on this date in an earlier year.">
      <span className={styles.memDate}><span className={styles.memYear}>{SAMPLE_MEMORY.year}</span><span className={styles.muted}>{SAMPLE_MEMORY.when}</span></span>
      <span className={styles.memoryText}>{SAMPLE_MEMORY.text}</span>
    </Crop>
  );
}

export function LookBackCrop() {
  return (
    <Crop title="This year" caption="Each dot is a day, and each month counts the days you wrote." className={styles.yearCrop}>
      <span className={styles.legend}>
        <span className={styles.legendItem}><span className={cx(styles.swatch, styles.tint1)} />Shorter pages</span>
        <span className={styles.legendItem}><span className={cx(styles.swatch, styles.tint2)} />Longer pages</span>
      </span>
      <span className={styles.months}>
        {SAMPLE_MONTHS.map((month) => (
          <span key={month.name} className={styles.month}>
            <span className={styles.monthHead}><span className={styles.monthName}>{month.name}</span><span className={styles.muted}>{month.written > 0 ? month.written : "–"}</span></span>
            <span className={styles.monthGrid}>
              {Array.from({ length: month.lead }, (_, i) => <span key={`lead-${i}`} />)}
              {month.cells.map((cell) => (
                <span key={cell.date} className={cx(styles.dot, cell.words > 0 && (cell.words < SAMPLE_LONG_PAGE ? styles.tint1 : styles.tint2), cell.future && styles.future, cell.date === SAMPLE_TODAY && styles.dotToday)} />
              ))}
            </span>
          </span>
        ))}
      </span>
    </Crop>
  );
}

export function SettingsCrop() {
  return (
    <Crop title="Settings" caption="Settings, where you export a backup and turn on two-factor sign-in." className={styles.settingsCrop}>
      <span className={styles.settingRow}><span className={styles.rowTitle}>Appearance</span><span className={styles.settingValue}>System</span></span>
      <span className={styles.settingRow}>
        <span className={styles.settingName}><span className={styles.rowTitle}>Two-factor sign-in</span><span className={styles.rowMeta}>Authenticator app and recovery codes</span></span>
        <span className={styles.settingValue}>On</span>
      </span>
      <span className={styles.settingRow}>
        <span className={styles.settingName}><span className={styles.rowTitle}>Backup and restore</span><span className={styles.rowMeta}>Everything you’ve written, in one file</span></span>
        <span className={styles.fakeButton}>Export backup</span>
      </span>
      <span className={styles.settingRow}>
        <span className={styles.settingName}><span className={styles.rowTitle}>Export as Markdown</span><span className={styles.rowMeta}>Plain text to read, cannot be restored</span></span>
        <span className={styles.fakeButton}>Export</span>
      </span>
    </Crop>
  );
}
