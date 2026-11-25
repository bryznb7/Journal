export function localDateString(date = new Date()): string {
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;
}

// Fires onTick with the new local day at each local midnight; setHours(24) stays correct on DST days.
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

// Reports each change of the local day. Timers pause while a laptop sleeps or a PWA is suspended, so the day is also re-checked (and the midnight timer re-armed) when the page becomes visible, gains focus or is shown again.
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

// Local midnight to next local midnight; never add 24 hours, DST days are 23 or 25 hours.
export function localDayRange(date: string): { from: string; to: string } {
  const [y, m, d] = date.split("-").map(Number);
  return { from: new Date(y, m - 1, d).toISOString(), to: new Date(y, m - 1, d + 1).toISOString() };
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

export function lifeWeeks(birthDate: string, today = localDateString()): number {
  const elapsed = Date.parse(`${today}T00:00:00Z`) - Date.parse(`${birthDate}T00:00:00Z`);
  return Math.min(5200, Math.max(0, Math.floor(elapsed / 604800000)));
}
