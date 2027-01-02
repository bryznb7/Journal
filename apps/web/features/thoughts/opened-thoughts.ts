import type { ApiClient } from "../../lib/api";
import type { Thought, ThoughtType } from "../../lib/types";
import { UNCATEGORIZED } from "../../lib/vault";
import { newestFirst, upsertThought } from "./thought-view";

const FETCH_ONE_BY_ONE = 20;

type Opened = { types: ThoughtType[]; thoughts: Thought[] | null };

const orNull = (cause: unknown): null => {
  if ((cause as { status?: number } | null)?.status === 404) return null;
  throw cause;
};

const wholeAnswer = ({ stamps }: { stamps?: Record<string, string> }) => {
  if (!stamps) throw new Error("Unable to load thoughts.");
  return stamps;
};

export function createOpenedThoughts(api: ApiClient) {
  let held: Thought[] | null = null;
  let state: Opened = { types: [], thoughts: null };
  let refreshes = 0;
  let savedMeanwhile = new Map<number, Thought>();
  const listeners = new Set<() => void>();
  const views = new WeakMap<Thought, Thought>();

  const view = (thought: Thought, names: Map<number, string>) => {
    const name = thought.typeId === null ? undefined : names.get(thought.typeId);
    const typeId = name === undefined ? null : thought.typeId;
    const typeName = name ?? UNCATEGORIZED;
    const known = views.get(thought) ?? thought;
    if (known.typeId === typeId && known.typeName === typeName) return known;
    const next = { ...thought, typeId, typeName };
    views.set(thought, next);
    return next;
  };
  const show = (types: ThoughtType[], thoughts: Thought[] | null) => {
    held = thoughts;
    const names = new Map(types.map((type) => [type.id, type.name]));
    state = { types, thoughts: thoughts && thoughts.map((thought) => view(thought, names)) };
    for (const listener of listeners) listener();
  };
  const withSaved = (thoughts: Thought[]) => {
    const merged = new Map(thoughts.map((thought) => [thought.id, thought]));
    for (const saved of savedMeanwhile.values()) {
      const answer = merged.get(saved.id);
      if (!answer || answer.updatedAt <= saved.updatedAt) merged.set(saved.id, saved);
    }
    return [...merged.values()].sort(newestFirst);
  };

  return {
    subscribe(listener: () => void) { listeners.add(listener); return () => { listeners.delete(listener); }; },
    snapshot: () => state,
    setTypes(update: (current: ThoughtType[]) => ThoughtType[]) { show(update(state.types), held); },
    saved(thought: Thought) {
      if (refreshes) savedMeanwhile.set(thought.id, thought);
      if (held) show(state.types, upsertThought(held, thought));
    },
    async refresh(signal: AbortSignal): Promise<void> {
      if (refreshes++ === 0) savedMeanwhile = new Map();
      try {
        const before = held;
        const everything = () => api<Thought[]>("/api/thoughts", { signal });
        const [types, stamps, all] = await Promise.all([
          api<ThoughtType[]>("/api/thought-types", { signal }),
          before && api<{ stamps?: Record<string, string> }>("/api/thoughts/stamps", { signal }).then(wholeAnswer, orNull),
          before ? null : everything()
        ]);
        const same = before && stamps ? before.filter((thought) => thought.id in stamps && stamps[thought.id] === thought.stamp) : [];
        const sameIds = new Set(same.map((thought) => String(thought.id)));
        const changed = stamps ? Object.keys(stamps).filter((id) => !sameIds.has(id)) : [];
        if (signal.aborted) return;
        if (stamps && changed.length && !before!.some((thought) => thought.id in stamps)) show(types, null);
        const thoughts = all ?? (!stamps || changed.length > FETCH_ONE_BY_ONE ? await everything()
          : [...same, ...(await Promise.all(changed.map((id) => api<Thought>(`/api/thoughts/${id}`, { signal }).catch(orNull)))).filter((thought) => thought !== null)]);
        if (!signal.aborted) show(types, withSaved(thoughts));
      } finally { refreshes--; }
    }
  };
}

const opened = new WeakMap<ApiClient, ReturnType<typeof createOpenedThoughts>>();

export function openedThoughts(api: ApiClient): ReturnType<typeof createOpenedThoughts> {
  const known = opened.get(api) ?? createOpenedThoughts(api);
  opened.set(api, known);
  return known;
}

export function forgetOpenedThoughts(api: ApiClient): void {
  opened.delete(api);
}
