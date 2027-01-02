const SILENT_MS = 4000;
const ANSWER_MS = 6000;
const AGAIN_MS = 1000;
const HEARD_MS = 20_000;
const READY_MS = 500;
const readingPages = ["/dashboard", "/thoughts", "/memories", "/wishlist"];
const controls = ["a", "button", "input", "label", "select", "summary", "textarea"].map((name) => `main ${name}`).join();

export type Line = ReturnType<typeof createLine>;

export const pageAnswers = (href: string, request: typeof fetch = globalThis.fetch, signal?: AbortSignal): Promise<boolean> =>
  request(href, { method: "HEAD", cache: "no-store", signal }).then((response) => ![502, 503, 504].includes(response.status), () => false);

export function createLine(answers: () => Promise<boolean> = () => pageAnswers("/icon-192.png", fetch, AbortSignal.timeout(ANSWER_MS))) {
  let last = -Infinity;
  let asking = false;
  const age = () => Math.abs(Date.now() - last);
  const heard = () => { last = Date.now(); };
  return {
    heard,
    alive: () => age() < HEARD_MS,
    async check() {
      if (asking || age() < HEARD_MS / 2) return;
      asking = true;
      if (await answers()) heard();
      asking = false;
    }
  };
}

export function createWayOut(options: { line: Line; writing(): boolean; mayLeave(): boolean; leave(silent: boolean): void; answers?(pathname: string): Promise<boolean> }) {
  const answers = options.answers ?? ((pathname) => pageAnswers(pathname, fetch, AbortSignal.timeout(ANSWER_MS)));
  let silence: ReturnType<typeof setTimeout> | undefined;
  let arrival = 0;
  let waiting = 0;
  let used = false;
  const giveUp = (mine: number, silent: boolean) => {
    if (waiting !== mine || used) return;
    if (options.writing() || !options.mayLeave()) { setTimeout(() => giveUp(mine, silent), AGAIN_MS); return; }
    waiting = 0;
    options.leave(silent);
  };
  return {
    moved(pathname: string) {
      used = false;
      clearTimeout(silence);
      const mine = waiting = readingPages.includes(pathname) || pathname.startsWith("/journal/") ? ++arrival : 0;
      if (mine) silence = setTimeout(() => { void answers(pathname).then((reached) => { if (!reached) giveUp(mine, true); }); }, SILENT_MS);
    },
    use() { used = true; },
    answered(reached: boolean | null, write: boolean) {
      if (reached) options.line.heard();
      if (write || reached === null) return;
      clearTimeout(silence);
      if (reached) waiting = 0;
      else if (waiting) giveUp(waiting, false);
    }
  };
}

export function createPageOpener(options: {
  line: Line;
  hasUnsent(): boolean;
  push(href: string): void;
  load(href: string): void;
  here?(): string;
  request?: typeof fetch;
}) {
  const here = options.here ?? (() => location.href);
  let taps = 0;
  let broken = false;
  const hold = (href: string, ahead: boolean): boolean => {
    const tap = ++taps;
    if (broken) { options.load(href); return true; }
    if (!options.hasUnsent() && (!ahead || options.line.alive())) return false;
    const from = here();
    void pageAnswers(href, options.request).then((answers) => {
      if (answers) options.line.heard();
      if (tap !== taps || here() !== from) return;
      if (answers) options.push(href);
      else options.load(href);
    });
    return true;
  };
  const open = (href: string, ahead = true) => { if (!hold(href, ahead)) options.push(href); };
  return {
    open,
    breakOff() { broken = true; },
    isBroken: () => broken,
    tap(href: string, ahead: boolean, hrefNow = href): boolean {
      if (hrefNow === href) return hold(href, ahead);
      open(hrefNow, false);
      return true;
    }
  };
}

export function watchWindow(options: { line: Line; wayOut: { use(): void }; pages: { breakOff(): void; isBroken(): boolean } }): () => void {
  const check = () => { void options.line.check(); };
  const use = (event: Event) => {
    check();
    if ((event.target as Element | null)?.closest?.(controls)) options.wayOut.use();
  };
  const failed = ({ target }: Event) => {
    if (target instanceof HTMLScriptElement || (target instanceof HTMLLinkElement && target.rel === "stylesheet")) options.pages.breakOff();
  };
  const click = (event: Event) => {
    if (options.pages.isBroken() && (event.target as Element | null)?.closest?.("a[href]")) event.stopPropagation();
  };
  const listeners = [["scroll", check], ["pointermove", check], ["pointerdown", use], ["keydown", use], ["error", failed], ["click", click]] as const;
  for (const [type, listener] of listeners) addEventListener(type, listener, { capture: true, passive: true });
  return () => { for (const [type, listener] of listeners) removeEventListener(type, listener, { capture: true }); };
}

const pageAgreesToLeave = (): boolean => dispatchEvent(new Event("beforeunload", { cancelable: true }));

export function loadOffline(worker: Pick<ServiceWorker, "postMessage">, load: () => void): void {
  const { port1, port2 } = new MessageChannel();
  const go = () => {
    clearTimeout(timer);
    port1.close();
    load();
  };
  const timer = setTimeout(go, READY_MS);
  port1.onmessage = go;
  worker.postMessage("unreachable", [port2]);
}

export function openPagesAhead(options: { writing(): boolean; hasUnsent(): boolean; push(href: string): void; load(href: string): void }) {
  const line = createLine();
  line.heard();
  const pages = createPageOpener({ line, hasUnsent: options.hasUnsent, push: options.push, load: options.load });
  const wayOut = createWayOut({
    line,
    writing: options.writing,
    mayLeave: () => !options.hasUnsent() && pageAgreesToLeave(),
    leave: (silent) => {
      const worker = navigator.serviceWorker?.controller;
      const load = () => options.load(location.href);
      if (worker && silent) loadOffline(worker, load);
      else if (worker) load();
    }
  });
  return { ...pages, wayOut, watch: () => watchWindow({ line, wayOut, pages }) };
}
