import { icons, brandMark } from "../../components/icons";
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

const SAMPLE_NAV = [
  { key: "home", label: "Home", current: true },
  { key: "journal", label: "Journal", current: false },
  { key: "thoughts", label: "Thoughts", current: false },
  { key: "memories", label: "Memories", current: false },
  { key: "wishlist", label: "Goals", current: false }
] as const;

function wordCount(lines: string[]) {
  return lines.join(" ").split(/\s+/).length;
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
          <span className={styles.screenBrand}>{brandMark}Nowment</span>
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
          <span className={styles.screenBrand}>{brandMark}Nowment</span>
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
