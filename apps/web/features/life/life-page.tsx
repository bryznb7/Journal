"use client";

import Link from "next/link";
import { useEffect, useMemo, useRef, useState, type KeyboardEvent, type ReactNode, type SyntheticEvent } from "react";
import { useNowment } from "../../components/app-shell";
import { icons } from "../../components/icons";
import { PageHead } from "../../components/page-head";
import { useResetOn } from "../../components/use-reset-on";
import { dayRange } from "../../lib/dates";
import { CELL_PITCH, WEEKS_PER_ROW, lifeRowLabel, lifeSummary, lifeWeeks, rowPaths, type LifeState, type LifeWeeks } from "../../lib/life-weeks";
import type { Settings, WrittenDays } from "../../lib/types";
import { ReviewError, ReviewLoading } from "../review/review-nav";
import shared from "../review/review.module.css";
import styles from "./life-page.module.css";

const cx = (...names: (string | false | undefined)[]) => names.filter(Boolean).join(" ");
const steps: Record<string, number> = { ArrowDown: 1, ArrowUp: -1, PageDown: 10, PageUp: -10 };
const settingsLink = "/settings#life";
const YEARS_AHEAD = 10;

export function LifePage() {
  const { api, today } = useNowment();
  const [data, setData] = useState<{ birthDate: string | null; dates: string[] } | null>(null);
  const [error, setError] = useState(false);
  const [attempt, setAttempt] = useState(0);

  useResetOn([api, attempt], () => { setData(null); setError(false); });
  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;
    Promise.all([
      api<Settings>("/api/settings", { signal }),
      api<WrittenDays>("/api/review/written-days", { signal })
    ])
      .then(([settings, written]) => { if (!signal.aborted) setData({ birthDate: settings.birthDate ?? null, dates: written.dates }); })
      .catch((cause: Error) => { if (!signal.aborted && cause.name !== "AbortError") setError(true); });
    return () => controller.abort();
  }, [api, attempt]);

  const state = useMemo(() => data && lifeWeeks(data.birthDate, today, data.dates), [data, today]);
  const head = <PageHead section="journal" title="Life in weeks" sub="Each square is one week of your life." />;
  if (error) return <>{head}<ReviewError message="Unable to load your weeks." retry={() => setAttempt((value) => value + 1)} /></>;
  if (!state) return <>{head}<ReviewLoading>Loading your weeks…</ReviewLoading></>;
  return <>{head}<LifeScreen state={state} /></>;
}

export function LifeScreen({ state }: { state: LifeState }) {
  if (state.kind === "ready") return <LifeView weeks={state.weeks} />;
  if (state.kind === "missing") return <LifeNote title="Add your birth date to begin" action="Add your birth date">
    <p>Life in weeks draws one row for each year of your life and one square for each week, up to the age of 90. The weeks you have lived are filled in, the weeks you wrote in carry a red dot, and the rest wait ahead.</p>
    <p className={styles.quiet}>Nowment counts the weeks from the birth date in your settings.</p>
  </LifeNote>;
  const reason = state.kind === "future"
    ? "The birth date in your settings is after today, so there are no weeks to draw yet."
    : state.kind === "beyond"
      ? "Life in weeks draws up to 120 years, and the birth date in your settings is further back than that."
      : "The birth date in your settings is not a real date.";
  return <LifeNote title="Check your birth date" action="Change your birth date"><p>{reason}</p></LifeNote>;
}

function LifeNote({ title, action, children }: { title: string; action: string; children: ReactNode }) {
  return <div className={shared.page}>
    <section className={`leaf ${shared.leaf} ${styles.note}`} aria-labelledby="life-note">
      <h2 id="life-note" className={styles.noteTitle}>{title}</h2>
      {children}
      <p className={styles.noteAction}><Link className="button-link primary" href={settingsLink}>{action}</Link></p>
    </section>
  </div>;
}

const swatches = [
  { key: "lived", label: "Weeks lived", d: "M1 1h8v8h-8z" },
  { key: "written", label: "Weeks you wrote in", d: "M1 5a4 4 0 1 0 8 0a4 4 0 1 0 -8 0z" },
  { key: "now", label: "This week", d: "M1.5 1.5h7v7h-7z" },
  { key: "ahead", label: "Weeks to come", d: "M1.5 1.5h7v7h-7z" }
] as const;

export function LifeView({ weeks }: { weeks: LifeWeeks }) {
  const [all, setAll] = useState(false);
  const folded = Math.min(weeks.rows, weeks.current.age + YEARS_AHEAD + 1);
  const count = all ? weeks.rows : folded;
  const rows = useMemo(() => Array.from({ length: count }, (_, age) => ({ age, paths: rowPaths(weeks, age), label: lifeRowLabel(weeks, age) })), [weeks, count]);
  const [focusRow, setFocusRow] = useState(weeks.current.age);
  const [hoverRow, setHoverRow] = useState<number | null>(null);
  const list = useRef<HTMLOListElement>(null);
  useResetOn([weeks], () => { setFocusRow(weeks.current.age); setHoverRow(null); setAll(false); });
  const toggleAll = () => {
    if (all && focusRow >= folded) setFocusRow(weeks.current.age);
    setHoverRow(null);
    setAll(!all);
  };

  const rowOf = (event: SyntheticEvent) => {
    const row = (event.target as HTMLElement).closest<HTMLElement>("[data-age]");
    return row ? Number(row.dataset.age) : null;
  };
  const move = (event: KeyboardEvent<HTMLOListElement>) => {
    if (event.altKey || event.ctrlKey || event.metaKey) return;
    const from = rowOf(event) ?? focusRow;
    const next = event.key in steps ? from + steps[event.key] : event.key === "Home" ? 0 : event.key === "End" ? count - 1 : null;
    if (next === null) return;
    event.preventDefault();
    const target = Math.max(0, Math.min(count - 1, next));
    setFocusRow(target);
    list.current?.querySelector<HTMLElement>(`[data-age="${target}"]`)?.focus();
  };
  const shown = rows[Math.min(hoverRow ?? focusRow, rows.length - 1)];

  return <div className={shared.page}>
    <section className={`leaf ${shared.leaf}`} aria-label="Your life in weeks">
      <p className={cx(shared.summary, styles.summary)}>{lifeSummary(weeks)}</p>
      <p className={styles.today}><Link className={`plain ${styles.todayLink}`} href={`/journal/${weeks.today}`}>Open today’s page{icons.right}</Link></p>
      <ul className={styles.legend}>
        {swatches.map((swatch) => <li key={swatch.key} className={styles.legendItem}>
          <svg className={styles.swatch} viewBox="0 0 10 10" aria-hidden="true" focusable="false"><path className={styles[swatch.key]} d={swatch.d} /></svg>
          {swatch.label}
        </li>)}
      </ul>
      <div className={styles.layout}>
        <div className={styles.grid}>
          <p className={styles.axis} aria-hidden="true"><span className={styles.axisAge}>Age</span><span className={styles.axisWeeks}><span>Week 1</span><span>{WEEKS_PER_ROW}</span></span></p>
          <ol
            ref={list}
            className={styles.rows}
            aria-label="Years of your life"
            onKeyDown={move}
            onFocus={(event) => { const age = rowOf(event); if (age !== null) { setFocusRow(age); setHoverRow(null); } }}
            onPointerOver={(event) => setHoverRow(rowOf(event))}
            onPointerLeave={() => setHoverRow(null)}
          >
            {rows.map(({ age, paths, label }) => <li key={age} data-age={age} tabIndex={age === focusRow ? 0 : -1} aria-label={label} className={cx(styles.row, age % 10 === 0 && styles.decade)}>
              <span className={styles.age} aria-hidden="true">{age % 10 === 0 ? age : ""}</span>
              <svg className={styles.cells} viewBox={`0 0 ${WEEKS_PER_ROW * CELL_PITCH} ${CELL_PITCH}`} aria-hidden="true" focusable="false">
                {paths.lived && <path className={styles.lived} d={paths.lived} />}
                {paths.written && <path className={styles.written} d={paths.written} />}
                {paths.ahead && <path className={styles.ahead} d={paths.ahead} />}
                {paths.now && <path className={styles.now} d={paths.now} />}
                {paths.nowWritten && <path className={styles.written} d={paths.nowWritten} />}
              </svg>
            </li>)}
          </ol>
          {folded < weeks.rows && <p className={styles.more}><button type="button" className="secondary" aria-expanded={all} onClick={toggleAll}>{all ? "Show fewer years" : `Show the years to ${weeks.rows}`}</button></p>}
        </div>
        <div className={styles.side}>
          <p className={styles.readout} aria-hidden="true">{shown.label}</p>
          <p className={styles.hint}>Tab to the years, then move between them with the arrow keys.</p>
        </div>
      </div>
      <details className={styles.byYear}>
        <summary className={styles.byYearSummary}>
          <span className={styles.byYearTitle}>Weeks written by year</span>
          <span className={styles.chevron} aria-hidden="true">{icons.right}</span>
        </summary>
        <table className={styles.table}>
          <thead>
            <tr><th scope="col">Age</th><th scope="col">Dates</th><th scope="col">Weeks lived</th><th scope="col">Weeks you wrote in</th></tr>
          </thead>
          <tbody>
            {weeks.years.map((year) => <tr key={year.age} className={cx(year.age === weeks.current.age && styles.thisYear)}>
              <th scope="row">{year.age === weeks.current.age ? `${year.age}, this year` : year.age}</th>
              <td>{dayRange(year.start, year.end, weeks.today)}</td>
              <td>{year.lived}</td>
              <td>{year.written}</td>
            </tr>)}
          </tbody>
        </table>
      </details>
    </section>
  </div>;
}
