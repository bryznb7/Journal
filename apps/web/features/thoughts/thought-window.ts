import type { Thought } from "../../lib/types";
import type { groupByDay } from "./thought-view";

const UNIT_ROWS = 40;
const FIRST_ROWS = 30;
const NEAR_PX = 800;
const DAY_MARGIN = 16;
const HEADING = 25;

export type DayUnit = { key: string; date: string; heading: string; thoughts: Thought[] };
type Gap = { gap: string[]; height: number; rows: number };
type Heights = ReadonlyMap<string, number>;

export function splitDays(groups: ReturnType<typeof groupByDay>): DayUnit[] {
  return groups.flatMap(({ date, heading, thoughts }) => Array.from({ length: Math.ceil(thoughts.length / UNIT_ROWS) }, (_, part) => ({
    key: part ? `${date}+${part}` : date, date, heading: part ? "" : heading, thoughts: thoughts.slice(part * UNIT_ROWS, (part + 1) * UNIT_ROWS)
  })));
}

export function mountedFirst(units: DayUnit[]): number {
  let rows = 0;
  const end = units.findIndex((unit) => { rows += unit.thoughts.length; return rows >= FIRST_ROWS; });
  return end < 0 ? units.length : end + 1;
}

function heightOf(unit: DayUnit, heights: Heights): number {
  return heights.get(unit.key) ?? unit.thoughts.reduce((sum, thought) => sum + (thought.title ? 87 : 61), unit.heading ? DAY_MARGIN + HEADING : 0);
}

export function rowGaps(units: DayUnit[], isMounted: (unit: DayUnit, index: number) => boolean, heights: Heights): (DayUnit | Gap)[] {
  const pieces: (DayUnit | Gap)[] = [];
  let open: Gap | null = null;
  units.forEach((unit, index) => {
    if (isMounted(unit, index)) { pieces.push(unit); open = null; return; }
    if (!open || open.rows + unit.thoughts.length > UNIT_ROWS) { open = { gap: [], height: 0, rows: 0 }; pieces.push(open); }
    open.gap.push(unit.key);
    open.height += heightOf(unit, heights);
    open.rows += unit.thoughts.length;
  });
  return pieces;
}

export function unitsNear(units: DayUnit[], heights: Heights, top: number, height: number): string[] {
  const near: string[] = [];
  let start = 0;
  for (const unit of units) {
    const end = start + heightOf(unit, heights);
    if (end > top - NEAR_PX && start < top + height + NEAR_PX) near.push(unit.key);
    start = end;
  }
  return near;
}

export function createMountedDays() {
  let state = { days: new Set<string>() as ReadonlySet<string>, all: false, heights: new Map() as Heights };
  let top: number | null = null;
  const listeners = new Set<() => void>();
  const set = (next: Partial<typeof state>) => { state = { ...state, ...next }; for (const listener of listeners) listener(); };
  return {
    subscribe(listener: () => void) { listeners.add(listener); return () => { listeners.delete(listener); }; },
    snapshot: () => state,
    add(keys: string[]) { if (keys.some((key) => !state.days.has(key))) set({ days: new Set([...state.days, ...keys]) }); },
    showAll() { if (!state.all) set({ all: true }); },
    restore(heights: Heights, keys: string[], at: number) { top = at; set({ heights, days: new Set([...state.days, ...keys]) }); },
    takeTop() { const at = top; top = null; return at; },
    measure(list: HTMLElement): Heights {
      const heights = new Map(state.heights);
      for (const day of list.querySelectorAll<HTMLElement>("[data-day]")) heights.set(day.dataset.day!, day.getBoundingClientRect().height + (day.querySelector("h3") ? DAY_MARGIN : 0));
      return heights;
    }
  };
}

type View = { filterKey: string; width: number; inPage: boolean; top: number; height: number; heights: Heights };

function createVisit() {
  let screens = 0;
  let left: View | null = null;
  let wentBack = false;
  const restores = new Set<() => void>();
  const back = () => { wentBack = true; for (const restore of restores) restore(); };
  return {
    enter() {
      if (screens++ === 0) window.addEventListener("popstate", back);
      return () => {
        screens--;
        setTimeout(() => { if (screens === 0) { left = null; window.removeEventListener("popstate", back); } }, 0);
      };
    },
    leave(view: View) { left = view; wentBack = false; },
    onBack(restore: () => void) { restores.add(restore); return () => { restores.delete(restore); }; },
    takeLeft(filterKey: string, width: number, inPage: boolean): View | null {
      const view = left;
      if (!view || view.filterKey !== filterKey || view.width !== width || view.inPage !== inPage || (inPage && !wentBack)) return null;
      left = null;
      return view;
    }
  };
}

export const visit = createVisit();
