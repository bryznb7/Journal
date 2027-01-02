import type { ApiClient } from "./api";
import { unreachable } from "./autosave";

const SETTLED_MS = 1000;
const SILENT_MS = 4000;
const ANSWER_MS = 10_000;
const readingPages = ["/dashboard", "/thoughts", "/memories", "/wishlist"];

export function watchReads(api: ApiClient, reads: { asked(): void; answered(reached: boolean | null): void }): ApiClient {
  return async <T>(path: string, init?: RequestInit): Promise<T> => {
    if (init?.method && init.method !== "GET") return api<T>(path, init);
    reads.asked();
    try {
      const body = await api<T>(path, init);
      reads.answered(true);
      return body;
    } catch (cause) {
      reads.answered(init?.signal?.aborted ? null : !unreachable(cause));
      throw cause;
    }
  };
}

export const pageAnswers = (href: string, request: typeof fetch = globalThis.fetch, signal?: AbortSignal): Promise<boolean> =>
  request(href, { method: "HEAD", cache: "no-store", signal }).then((response) => ![502, 503, 504].includes(response.status), () => false);

export function createArrivals(options: { onSettled(): void; onUnreachable(): void; answers?(pathname: string): Promise<boolean> }) {
  const answers = options.answers ?? ((pathname) => pageAnswers(pathname, fetch, AbortSignal.timeout(ANSWER_MS)));
  let settling: ReturnType<typeof setTimeout> | undefined;
  let silence: ReturnType<typeof setTimeout> | undefined;
  let open = 0;
  let shown: string | null = null;
  let arrival = 0;
  let waiting = 0;
  const giveUp = (mine: number) => { if (waiting === mine) { waiting = 0; options.onUnreachable(); } };
  return {
    show(pathname: string) {
      const moved = shown !== null && shown !== pathname;
      shown = pathname;
      clearTimeout(silence);
      const mine = waiting = moved && (readingPages.includes(pathname) || pathname.startsWith("/journal/")) ? ++arrival : 0;
      if (mine) silence = setTimeout(() => { void answers(pathname).then((reached) => { if (!reached) giveUp(mine); }); }, SILENT_MS);
    },
    asked() {
      open++;
      clearTimeout(settling);
    },
    answered(reached: boolean | null) {
      open--;
      clearTimeout(settling);
      if (!open && reached !== false && shown !== "/journal") settling = setTimeout(options.onSettled, SETTLED_MS);
      if (reached === null) return;
      clearTimeout(silence);
      if (reached) waiting = 0;
      else if (waiting) giveUp(waiting);
    }
  };
}

export function createPageOpener(options: {
  hasUnsent(): boolean;
  push(href: string): void;
  load(href: string): void;
  here?(): string;
  request?: typeof fetch;
}) {
  const here = options.here ?? (() => location.href);
  let taps = 0;
  const hold = (href: string): boolean => {
    const tap = ++taps;
    if (!options.hasUnsent()) return false;
    const from = here();
    void pageAnswers(href, options.request).then((answers) => {
      if (tap !== taps || here() !== from) return;
      if (answers) options.push(href);
      else options.load(href);
    });
    return true;
  };
  const open = (href: string) => { if (!hold(href)) options.push(href); };
  return {
    open,
    tap(href: string, hrefNow = href): boolean {
      if (hrefNow === href) return hold(href);
      open(hrefNow);
      return true;
    }
  };
}

export function savesData(connection: { saveData?: boolean; effectiveType?: string } | undefined): boolean {
  return !!connection && (!!connection.saveData || ["slow-2g", "2g"].includes(connection.effectiveType ?? ""));
}
