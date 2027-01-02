export function localDateString(date = new Date()): string {
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;
}

export function scheduleMidnight(
  now: () => Date,
  setTimer: (callback: () => void, delay: number) => unknown,
  onTick: (day: string) => void,
  clearTimer = (timer: unknown) => clearTimeout(timer as ReturnType<typeof setTimeout>),
): () => void {
  let timer: unknown;
  const arm = () => {
    const current = now();
    const midnight = new Date(current);
    midnight.setHours(24, 0, 0, 0);
    timer = setTimer(() => {
      onTick(localDateString(now()));
      arm();
    }, midnight.getTime() - current.getTime());
  };
  arm();
  return () => clearTimer(timer);
}

type DayEvents = Pick<EventTarget, "addEventListener" | "removeEventListener">;

export function watchLocalDay(
  onChange: (day: string) => void,
  options: {
    now?: () => Date;
    setTimer?: (callback: () => void, delay: number) => unknown;
    clearTimer?: (timer: unknown) => void;
    win?: DayEvents;
    doc?: DayEvents & Pick<Document, "visibilityState">;
  } = {},
): () => void {
  const now = options.now ?? (() => new Date());
  const setTimer = options.setTimer ?? ((callback: () => void, delay: number) => setTimeout(callback, delay));
  const clearTimer = options.clearTimer ?? ((timer: unknown) => clearTimeout(timer as ReturnType<typeof setTimeout>));
  const win = options.win ?? window;
  const doc = options.doc ?? document;
  let day = localDateString(now());
  const update = () => {
    const next = localDateString(now());
    if (next !== day) { day = next; onChange(next); }
  };
  let stop = scheduleMidnight(now, setTimer, update, clearTimer);
  const wake = () => {
    if (doc.visibilityState === "hidden") return;
    update();
    stop();
    stop = scheduleMidnight(now, setTimer, update, clearTimer);
  };
  win.addEventListener("focus", wake);
  win.addEventListener("pageshow", wake);
  doc.addEventListener("visibilitychange", wake);
  return () => {
    stop();
    win.removeEventListener("focus", wake);
    win.removeEventListener("pageshow", wake);
    doc.removeEventListener("visibilitychange", wake);
  };
}

export function localDayRange(date: string): { from: string; to: string } {
  const [y, m, d] = date.split("-").map(Number);
  return { from: new Date(y, m - 1, d).toISOString(), to: new Date(y, m - 1, d + 1).toISOString() };
}

const zoneFormat = (timeZone: string | undefined) => new Intl.DateTimeFormat([], { timeZone, calendar: "gregory", numberingSystem: "latn", year: "numeric", month: "2-digit", day: "2-digit" });
let lastZone: { timeZone: string; format: Intl.DateTimeFormat } | null = null;

function zoneDay(at: number, timeZone: string | undefined): string {
  if (timeZone !== undefined && lastZone?.timeZone !== timeZone) lastZone = { timeZone, format: zoneFormat(timeZone) };
  const parts = (timeZone !== undefined && lastZone ? lastZone.format : zoneFormat(undefined)).formatToParts(at);
  const part = (type: string) => parts.find((value) => value.type === type)?.value ?? "";
  return `${part("year").padStart(4, "0")}-${part("month")}-${part("day")}`;
}

export function dayInZone(at: number, timeZone?: string): string | null {
  if (!Number.isFinite(at) || Math.abs(at) > 8.64e15) return null;
  let day: string;
  try { day = zoneDay(at, timeZone || undefined); } catch { day = zoneDay(at, undefined); }
  return isValidDate(day) ? day : null;
}

export function isValidDate(value: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const date = new Date(`${value}T00:00:00Z`);
  return !Number.isNaN(date.valueOf()) && date.toISOString().slice(0, 10) === value;
}

export function calendarMonthDays(month: string): { date: string; day: number; weekday: number }[] {
  if (!/^\d{4}-\d{2}$/.test(month)) throw new Error("Invalid calendar month.");
  const first = new Date(`${month}-01T00:00:00Z`);
  if (Number.isNaN(first.valueOf()) || first.toISOString().slice(0, 7) !== month) throw new Error("Invalid calendar month.");
  const last = new Date(first);
  last.setUTCMonth(last.getUTCMonth() + 1);
  last.setUTCDate(0);
  return Array.from({ length: last.getUTCDate() }, (_, index) => ({
    date: `${month}-${String(index + 1).padStart(2, "0")}`,
    day: index + 1,
    weekday: (first.getUTCDay() + index) % 7
  }));
}

const dailyPrompts = [
  "What gave you energy today?",
  "What moment would you like to remember?",
  "What surprised you today?",
  "What did you learn about yourself today?",
  "What are you grateful for right now?",
  "What felt difficult, and what helped?",
  "What deserves more of your attention?",
  "What are you looking forward to?",
  "What did you do today that mattered?",
  "What would you like to release?",
  "What made today feel meaningful?",
  "What are you carrying with you today?",
  "What would make tomorrow gentler?",
  "What is one thing you do not want to forget?"
];

export function dailyPrompt(date: string, offset = 0): string {
  const day = Math.floor(Date.parse(`${date}T00:00:00Z`) / 86400000) + offset;
  return dailyPrompts[((day % dailyPrompts.length) + dailyPrompts.length) % dailyPrompts.length];
}

export const WEEKDAY_NAMES = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
export const MONTH_NAMES = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];

function dayParts(date: string) {
  const [year, month, day] = date.slice(0, 10).split("-").map(Number);
  return { year, month, day, weekday: new Date(Date.UTC(year, month - 1, day)).getUTCDay() };
}

const yearSuffix = (date: string, today: string) => (date.slice(0, 4) === today.slice(0, 4) ? "" : ` ${date.slice(0, 4)}`);

export function weekdayOf(date: string, form: "long" | "short" = "long"): string {
  const name = WEEKDAY_NAMES[dayParts(date).weekday];
  return form === "long" ? name : name.slice(0, 3);
}

export function dayMonth(date: string, today: string): string {
  const { month, day } = dayParts(date);
  return `${day} ${MONTH_NAMES[month - 1]}${yearSuffix(date, today)}`;
}

export function longDay(date: string, today: string): string {
  return `${weekdayOf(date)} ${dayMonth(date, today)}`;
}

export function fullDate(date: string): string {
  const { month, day } = dayParts(date);
  return `${day} ${MONTH_NAMES[month - 1]} ${date.slice(0, 4)}`;
}

export function fullDay(date: string): string {
  return `${weekdayOf(date)} ${fullDate(date)}`;
}

export function dateSpan(from: string, to: string): string {
  const start = dayParts(from);
  const end = dayParts(to);
  if (from.slice(5, 10) === "01-01" && to.slice(5, 10) === "12-31") {
    return start.year === end.year ? from.slice(0, 4) : `${from.slice(0, 4)} to ${to.slice(0, 4)}`;
  }
  if (from === to) return fullDate(from);
  if (start.year !== end.year) return `${fullDate(from)} to ${fullDate(to)}`;
  if (start.month !== end.month) return `${start.day} ${MONTH_NAMES[start.month - 1]} to ${fullDate(to)}`;
  return `${start.day} to ${fullDate(to)}`;
}

export function shortDay(date: string, today: string): string {
  const { month, day } = dayParts(date);
  return `${day} ${MONTH_NAMES[month - 1].slice(0, 3)}${yearSuffix(date, today)}`;
}

export function dayRange(from: string, to: string, today: string): string {
  return `${shortDay(from, today)} to ${shortDay(to, today)}`;
}

export function monthName(month: string): string {
  return MONTH_NAMES[Number(month.slice(5, 7)) - 1];
}

export function monthYear(month: string): string {
  return `${monthName(month)} ${month.slice(0, 4)}`;
}

export function clockTime(at: Date): string {
  return `${String(at.getHours()).padStart(2, "0")}:${String(at.getMinutes()).padStart(2, "0")}`;
}

export function dayTime(at: Date, today: string): string {
  return `${shortDay(localDateString(at), today)}, ${clockTime(at)}`;
}
