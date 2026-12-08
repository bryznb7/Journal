import { dayMonth, isValidDate } from "./dates";

export const WEEKS_PER_ROW = 52;
export const DEFAULT_ROWS = 90;
export const AGE_LIMIT = 120;

export type LifeWeek = { age: number; week: number };
export type LifeYear = { age: number; start: string; end: string; lived: number; written: number };
export type LifeWeeks = {
  birthDate: string;
  today: string;
  current: LifeWeek;
  rows: number;
  lived: number;
  written: number;
  writtenWeeks: ReadonlySet<number>;
  years: LifeYear[];
};
export type LifeState =
  | { kind: "missing" }
  | { kind: "invalid" }
  | { kind: "future" }
  | { kind: "beyond" }
  | { kind: "ready"; weeks: LifeWeeks };

const DAY_MS = 86_400_000;
const dayNumber = (date: string) => Date.parse(`${date}T00:00:00Z`) / DAY_MS;
const dateOf = (day: number) => new Date(day * DAY_MS).toISOString().slice(0, 10);
const isLeap = (year: number) => year % 4 === 0 && (year % 100 !== 0 || year % 400 === 0);
const count = (n: number) => n.toLocaleString("en-GB");

export function birthday(birthDate: string, age: number): string {
  const year = Number(birthDate.slice(0, 4)) + age;
  const monthDay = birthDate.slice(5, 10);
  return `${String(year).padStart(4, "0")}-${monthDay === "02-29" && !isLeap(year) ? "02-28" : monthDay}`;
}

export function ageOn(birthDate: string, date: string): number {
  const age = Number(date.slice(0, 4)) - Number(birthDate.slice(0, 4));
  return birthday(birthDate, age) > date ? age - 1 : age;
}

export function weekOf(birthDate: string, date: string): LifeWeek | null {
  const age = ageOn(birthDate, date);
  if (age < 0) return null;
  const week = Math.floor((dayNumber(date) - dayNumber(birthday(birthDate, age))) / 7);
  return { age, week: Math.min(WEEKS_PER_ROW - 1, week) };
}

export function weekSpan(birthDate: string, { age, week }: LifeWeek): { start: string; end: string } {
  const start = dayNumber(birthday(birthDate, age)) + week * 7;
  const end = week < WEEKS_PER_ROW - 1 ? start + 6 : dayNumber(birthday(birthDate, age + 1)) - 1;
  return { start: dateOf(start), end: dateOf(end) };
}

export function lifeWeeks(birthDate: string | null, today: string, dates: readonly string[]): LifeState {
  if (!birthDate) return { kind: "missing" };
  if (!isValidDate(birthDate)) return { kind: "invalid" };
  if (birthDate > today) return { kind: "future" };
  const current = weekOf(birthDate, today);
  if (!current) return { kind: "future" };
  if (current.age >= AGE_LIMIT) return { kind: "beyond" };

  const writtenWeeks = new Set<number>();
  const perAge = Array.from({ length: current.age + 1 }, () => 0);
  for (const date of dates) {
    if (date < birthDate || date > today || !isValidDate(date)) continue;
    const week = weekOf(birthDate, date);
    if (!week) continue;
    const index = week.age * WEEKS_PER_ROW + week.week;
    if (writtenWeeks.has(index)) continue;
    writtenWeeks.add(index);
    perAge[week.age] += 1;
  }

  const years = perAge.map((written, age): LifeYear => ({
    age,
    start: birthday(birthDate, age),
    end: dateOf(dayNumber(birthday(birthDate, age + 1)) - 1),
    lived: age < current.age ? WEEKS_PER_ROW : current.week + 1,
    written
  }));

  return {
    kind: "ready",
    weeks: {
      birthDate,
      today,
      current,
      rows: Math.max(DEFAULT_ROWS, (Math.floor(current.age / 10) + 1) * 10),
      lived: current.age * WEEKS_PER_ROW + current.week + 1,
      written: writtenWeeks.size,
      writtenWeeks,
      years
    }
  };
}

export function lifeSummary(weeks: LifeWeeks): string {
  const lived = `You have lived ${count(weeks.lived)} ${weeks.lived === 1 ? "week" : "weeks"}.`;
  if (weeks.written === 0) return `${lived} You have not written in any of them yet.`;
  if (weeks.written === weeks.lived && weeks.lived === 1) return `${lived} You wrote in it.`;
  return `${lived} You wrote in ${count(weeks.written)} of them.`;
}

export function yearRange(weeks: LifeWeeks, age: number): string {
  const start = birthday(weeks.birthDate, age);
  const end = dateOf(dayNumber(birthday(weeks.birthDate, age + 1)) - 1);
  return `${dayMonth(start, weeks.today)} to ${dayMonth(end, weeks.today)}`;
}

export function lifeRowLabel(weeks: LifeWeeks, age: number): string {
  const range = yearRange(weeks, age);
  const year = weeks.years[age];
  if (!year) return `Age ${age}, ${range}: weeks to come.`;
  const wrote = year.written === 0 ? "none of them" : year.written === year.lived && year.lived === 1 ? "it" : `${count(year.written)} of them`;
  if (age === weeks.current.age) return `Age ${age}, this year, ${range}: ${year.lived} of ${WEEKS_PER_ROW} weeks lived, you wrote in ${wrote}.`;
  return `Age ${age}, ${range}: ${year.lived} weeks lived, you wrote in ${wrote}.`;
}

export type RowPaths = { lived: string; written: string; ahead: string; now: string; nowWritten: string };

export const CELL_PITCH = 10;

export function rowPaths(weeks: LifeWeeks, age: number): RowPaths {
  const now = weeks.current.age * WEEKS_PER_ROW + weeks.current.week;
  const paths: RowPaths = { lived: "", written: "", ahead: "", now: "", nowWritten: "" };
  for (let week = 0; week < WEEKS_PER_ROW; week += 1) {
    const index = age * WEEKS_PER_ROW + week;
    const x = week * CELL_PITCH;
    const written = weeks.writtenWeeks.has(index);
    if (index > now) paths.ahead += `M${x + 1.5} 1.5h7v7h-7z`;
    else if (index === now) {
      paths.now += `M${x + 1.5} 1.5h7v7h-7z`;
      if (written) paths.nowWritten += `M${x + 3} 5a2 2 0 1 0 4 0a2 2 0 1 0 -4 0z`;
    } else if (written) paths.written += `M${x + 1} 5a4 4 0 1 0 8 0a4 4 0 1 0 -8 0z`;
    else paths.lived += `M${x + 1} 1h8v8h-8z`;
  }
  return paths;
}
