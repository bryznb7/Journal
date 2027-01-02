import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import test from "node:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { UpdateBanner } from "../components/update-banner";
import { scheduleMidnight, watchLocalDay } from "../lib/dates";

const read = (path: string) => readFileSync(new URL(`../${path}`, import.meta.url), "utf8");

test("the worker is registered in production only", () => {
  const worker = read("components/service-worker.tsx");
  assert.ok(worker.includes('navigator.serviceWorker.register("/sw.js")'));
  assert.ok(worker.includes('process.env.NODE_ENV === "production"'));
  assert.ok(read("app/layout.tsx").includes("<ServiceWorker />"));
  assert.ok(!read("app/manifest.ts").includes("No service worker"));
});

test("AC-17: both editors label Offline in the footer only, never in the toast", () => {
  for (const file of ["features/journal/day-editor.tsx", "features/thoughts/thought-editor-page.tsx"]) {
    const source = read(file);
    assert.ok(source.includes("Can't reach Nowment. Kept on this device, will retry"), file);
    assert.doesNotMatch(source, /setStatus\([^\n]*Offline/, file);
  }
});

test("AC-18: the hook adopts session drafts before creating the saver and retries on reconnect", () => {
  const source = read("features/journal/use-autosave.ts");
  const adopt = source.indexOf("adoptSessionDraft(draftKey, sessionStorage, localStorage)");
  assert.ok(adopt > source.indexOf("useEffect("));
  assert.ok(adopt < source.indexOf("createAutosaver("));
  assert.match(source, /const (\w+) = watchReconnect\(/);
  const stop = source.match(/const (\w+) = watchReconnect\(/)![1];
  assert.match(source, new RegExp(`return \\(\\) => \\{ ${stop}\\(\\);`));
  assert.match(source, /reconnectWillTell: \(\) => reconnectWillTell\(navigator, document\)/);
});

test("AC-19: sign-out confirms before deleting drafts and account deletion clears them", () => {
  const shell = read("components/app-shell.tsx");
  for (const text of ['confirmLabel="Sign out and delete unsaved writing"', "signOutDevice(", "Unsaved writing on this device:", "pendingDraftLinks("]) {
    assert.ok(shell.includes(text), text);
  }
  assert.doesNotMatch(shell, /finally\s*\{[^}]*location\.assign\("\/sign-in"\)/);
  const account = read("features/account/account-page.tsx");
  const deleted = account.indexOf('"/api/account", "DELETE"');
  const cleared = account.indexOf("userDraftKeys(");
  assert.ok(deleted >= 0 && deleted < cleared && cleared < account.indexOf('fullPageLoad("/sign-up")'));
});

test("AC-39: deleting a thought or restoring a backup removes obsolete drafts", () => {
  for (const file of ["features/thoughts/thought-editor-page.tsx"]) {
    const source = read(file);
    const deleted = source.indexOf('method: "DELETE"');
    assert.ok(deleted >= 0 && source.indexOf("removeDraft(", deleted) > deleted, file);
  }
  const settings = read("features/settings/settings-page.tsx");
  const restored = settings.indexOf("(counts) =>");
  assert.ok(restored >= 0 && settings.indexOf("userDraftKeys(", restored) > restored);
  assert.ok(settings.includes("Unsaved writing on this device is deleted."));
});

test("AC-23 scheduleMidnight re-arms at each local midnight", (t) => {
  t.mock.timers.enable({ apis: ["setTimeout", "Date"], now: new Date(2026, 10, 18, 23, 59, 0) });
  const ticks: string[] = [];
  const stop = scheduleMidnight(() => new Date(), setTimeout, (day) => ticks.push(day));
  t.mock.timers.tick(59_000);
  assert.deepEqual(ticks, []);
  t.mock.timers.tick(1_000);
  assert.deepEqual(ticks, ["2026-11-19"]);
  t.mock.timers.tick(24 * 3600_000);
  assert.deepEqual(ticks, ["2026-11-19", "2026-11-20"]);
  stop();
  t.mock.timers.tick(24 * 3600_000);
  assert.deepEqual(ticks, ["2026-11-19", "2026-11-20"]);
});

test("watchLocalDay re-checks the day on wake when the midnight timer slept through", () => {
  let clock = new Date(2026, 10, 18, 22, 0, 0);
  const timers = new Set<number>();
  let nextTimer = 0;
  const listeners = new Map<string, Set<() => void>>();
  const target = {
    addEventListener: (type: string, listener: () => void) => { if (!listeners.has(type)) listeners.set(type, new Set()); listeners.get(type)!.add(listener); },
    removeEventListener: (type: string, listener: () => void) => { listeners.get(type)?.delete(listener); },
    dispatchEvent: () => true
  };
  const doc = { ...target, visibilityState: "hidden" as DocumentVisibilityState };
  const emit = (type: string) => { for (const listener of [...(listeners.get(type) ?? [])]) listener(); };
  const days: string[] = [];
  const stop = watchLocalDay((day) => days.push(day), {
    now: () => clock, win: target as never, doc: doc as never,
    setTimer: () => { timers.add(++nextTimer); return nextTimer; },
    clearTimer: (timer) => { timers.delete(timer as number); }
  });
  assert.equal(timers.size, 1);
  clock = new Date(2026, 10, 19, 7, 30, 0);
  emit("visibilitychange");
  assert.deepEqual(days, [], "a hidden page does not update");
  doc.visibilityState = "visible";
  emit("visibilitychange");
  assert.deepEqual(days, ["2026-11-19"]);
  assert.equal(timers.size, 1, "the midnight timer is re-armed, not duplicated");
  emit("focus");
  emit("pageshow");
  assert.deepEqual(days, ["2026-11-19"], "an unchanged day is not reported again");
  clock = new Date(2026, 10, 20, 8, 0, 0);
  emit("focus");
  assert.deepEqual(days, ["2026-11-19", "2026-11-20"]);
  stop();
  assert.equal(timers.size, 0);
  assert.equal([...listeners.values()].reduce((count, set) => count + set.size, 0), 0);
});

test("watchLocalDay reports the new day when the midnight timer fires", (t) => {
  t.mock.timers.enable({ apis: ["setTimeout", "Date"], now: new Date(2026, 10, 18, 23, 59, 0) });
  const target = { addEventListener() {}, removeEventListener() {}, dispatchEvent: () => true };
  const days: string[] = [];
  const stop = watchLocalDay((day) => days.push(day), { win: target, doc: { ...target, visibilityState: "visible" } });
  t.mock.timers.tick(60_000);
  assert.deepEqual(days, ["2026-11-19"]);
  stop();
});

test("an unchanged status keeps the same state object, so a keystroke does not re-render the shell", () => {
  assert.match(read("components/app-shell.tsx"), /setStatusValue\(\(previous\) => previous\.message === message && previous\.state === state \? previous : \{ message, state \}\)/);
});

test("the shell's today re-checks on wake and pages read it from the shell", () => {
  const shell = read("components/app-shell.tsx");
  assert.ok(shell.includes("watchLocalDay("));
  assert.ok(/const context = signedIn && userId && vault \? \{[^}]*\btoday\b/.test(shell), "today is provided by the shell context");
  for (const file of ["features/dashboard/dashboard-page.tsx", "features/review/week-page.tsx", "features/memories/memories-page.tsx"]) {
    const source = read(file);
    assert.ok(!source.includes("localDateString()"), `${file} must not read the clock once on mount`);
    assert.match(source, /\btoday\b[^;]*= useNowment\(\)|\{[^}]*\btoday\b[^}]*\} = useNowment\(\)/, file);
  }
});

test("AC-17 UpdateBanner", () => {
  const html = renderToStaticMarkup(createElement(UpdateBanner));
  assert.ok(html.includes('class="update-banner"'));
  assert.ok(html.includes('role="alert"'));
  assert.ok(html.includes("Nowment has been updated. Reload to continue. Unsaved journal and thought writing is kept on this device."));
  assert.ok(html.includes('<button type="button">Reload</button>'));
});

test("components the shell renders outside its unlocked page only mount once the shell has an account, a user id and a vault", () => {
  const shell = read("components/app-shell.tsx");
  const provider = shell.slice(shell.indexOf("<ShellContext.Provider value={context}>"), shell.indexOf("</ShellContext.Provider>"));
  const unlocked = provider.slice(provider.indexOf(": ready && unlocked"), provider.indexOf("<ShellSkeleton"));
  const outside = provider.replace(unlocked, "");
  for (const file of readdirSync(new URL("../components/", import.meta.url)).filter((name) => name.endsWith(".tsx"))) {
    if (file === "app-shell.tsx" || !read(`components/${file}`).includes("useNowment()")) continue;
    for (const name of [...read(`components/${file}`).matchAll(/export function (\w+)/g)].map((match) => match[1])) {
      for (const use of outside.matchAll(new RegExp(`\\{([^{}]*)<${name}\\b`, "g"))) assert.match(use[1], /\bsignedIn && userId && vault &&\s*$/, `<${name}> renders before the shell has a context`);
    }
  }
});
