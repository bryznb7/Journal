import { unreachable, type ApiClient } from "./api";

const SETTLED_MS = 1000;

export type ReadWatcher = { asked(write: boolean): void; answered(reached: boolean | null, write: boolean): void };

export function watchReads(api: ApiClient, watcher: ReadWatcher): ApiClient {
  return async <T>(path: string, init?: RequestInit): Promise<T> => {
    const write = !!init?.method && init.method !== "GET";
    watcher.asked(write);
    try {
      const body = await api<T>(path, init);
      watcher.answered(true, write);
      return body;
    } catch (cause) {
      watcher.answered(init?.signal?.aborted ? null : !unreachable(cause), write);
      throw cause;
    }
  };
}

export function createArrivals(onSettled: () => void) {
  const open = { reads: 0, writes: 0 };
  let settling: ReturnType<typeof setTimeout> | undefined;
  let shown: string | null = null;
  let next: { moved(pathname: string): void; answered: ReadWatcher["answered"] } | null = null;
  return {
    writing: () => open.writes > 0,
    follow(follower: NonNullable<typeof next>) { next = follower; },
    show(pathname: string) {
      if (shown !== null && shown !== pathname) next?.moved(pathname);
      shown = pathname;
    },
    asked(write: boolean) {
      open[write ? "writes" : "reads"]++;
      if (!write) clearTimeout(settling);
    },
    answered(reached: boolean | null, write: boolean) {
      open[write ? "writes" : "reads"]--;
      next?.answered(reached, write);
      if (write || next) return;
      clearTimeout(settling);
      if (!open.reads && reached !== false && shown !== "/journal") settling = setTimeout(onSettled, SETTLED_MS);
    }
  };
}

export function savesData(connection: { saveData?: boolean; effectiveType?: string } | undefined): boolean {
  return !!connection && (!!connection.saveData || ["slow-2g", "2g"].includes(connection.effectiveType ?? ""));
}
