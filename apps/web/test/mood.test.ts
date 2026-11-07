import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";
import { createMoodWriter } from "../components/mood-picker";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { MoodBars } from "../components/charts";

const changed = "Your account changed. Reload to continue.";
const tick = () => new Promise((resolve) => setImmediate(resolve));

function deferred() {
  let resolve!: () => void;
  let reject!: (error: Error) => void;
  const promise = new Promise<void>((res, rej) => { resolve = res; reject = rej; });
  return { promise, resolve, reject };
}

function harness() {
  const sent: (number | null)[] = [];
  const sends: ReturnType<typeof deferred>[] = [];
  const verifies: ReturnType<typeof deferred>[] = [];
  const values: (number | null)[] = [];
  const errors: string[] = [];
  const writer = createMoodWriter({
    send(m) { sent.push(m); const d = deferred(); sends.push(d); return d.promise; },
    verify() { const d = deferred(); verifies.push(d); return d.promise; },
    onValue: (m) => values.push(m),
    onError: (message) => errors.push(message)
  });
  return { writer, sent, sends, verifies, values, errors };
}

test("mood writes go out in tap order", async () => {
  const h = harness();
  h.writer.set(3);
  h.writer.set(5);
  await tick();
  h.sends[0].resolve();
  await tick();
  h.verifies[0].resolve();
  await tick();
  h.sends[1].resolve();
  await tick();
  assert.deepEqual(h.sent, [3, 5]);
  assert.equal(h.values.at(-1), 5);
  assert.deepEqual(h.errors, []);
});

test("a superseded failed write is silent", async () => {
  const h = harness();
  h.writer.set(3);
  h.writer.set(5);
  const taps = h.values.length;
  await tick();
  h.sends[0].reject(new Error("Request failed."));
  await tick();
  h.verifies[0].resolve();
  await tick();
  h.sends[1].resolve();
  await tick();
  assert.equal(h.values.at(-1), 5);
  assert.ok(!h.values.slice(taps).includes(null));
  assert.deepEqual(h.errors, []);
});

test("a failed last write rolls back to the confirmed mood", async () => {
  const h = harness();
  h.writer.load(2);
  h.writer.set(4);
  await tick();
  h.sends[0].reject(new Error("Request failed."));
  await tick();
  assert.equal(h.values.at(-1), 2);
  assert.deepEqual(h.errors, ["Couldn't save mood."]);
});

test("clearing sends null", async () => {
  const h = harness();
  h.writer.set(null);
  await tick();
  assert.deepEqual(h.sent, [null]);
});

test("a load after a tap is dropped", async () => {
  const h = harness();
  h.writer.set(5);
  h.writer.load(3);
  await tick();
  h.sends[0].reject(new Error("Request failed."));
  await tick();
  assert.equal(h.values.at(-1), null);
  assert.ok(!h.values.includes(3));
});

test("an account change stops queued mood writes", async () => {
  const h = harness();
  h.writer.set(3);
  h.writer.set(5);
  await tick();
  assert.equal(h.verifies.length, 0);
  h.sends[0].resolve();
  await tick();
  assert.equal(h.verifies.length, 1);
  h.verifies[0].reject(new Error(changed));
  await tick();
  assert.deepEqual(h.sent, [3]);
  assert.equal(h.values.at(-1), 3);
  assert.deepEqual(h.errors, [changed]);
  h.writer.set(4);
  await tick();
  assert.deepEqual(h.sent, [3]);
});

test("MoodBars renders labels, titles, heights and the scale note", () => {
  const html = renderToStaticMarkup(createElement(MoodBars, { label: "Average mood by weekday", items: [{ name: "Monday", short: "Mon", average: 4, days: 2 }, { name: "Tuesday", short: "Tue", average: null, days: 0 }] }));
  for (const part of ['aria-label="Average mood by weekday: Monday 4.0, Tuesday no ratings"', 'title="Monday: average 4.0 (Good) over 2 days"', 'title="Tuesday: no ratings"', "height:80%", "height:0%", ">4.0<", ">–<", "1 Rough · 5 Great"]) assert.ok(html.includes(part), part);
});

const source = (path: string) => readFileSync(new URL(`../features/${path}`, import.meta.url), "utf8");

test("the journal and dashboard place the mood picker", () => {
  const journal = source("journal/journal-page.tsx");
  const picker = journal.indexOf("<MoodPicker key={date} date={date} />");
  assert.ok(picker > journal.indexOf("journal-onboarding"));
  assert.ok(picker < journal.indexOf('className="prompt"'));
  const dashboard = source("dashboard/dashboard-page.tsx");
  const dashboardPicker = dashboard.indexOf("<MoodPicker key={today} date={today} />");
  assert.ok(dashboardPicker > dashboard.indexOf("hero-actions"));
});

test("the week and year pages read moods without failing the page", () => {
  for (const file of ["review/week-page.tsx", "review/year-page.tsx"]) {
    const page = source(file);
    assert.ok(page.includes("/api/mood?from="), file);
    assert.ok(page.includes(".catch(() => [])"), file);
  }
  const year = source("review/year-page.tsx");
  assert.ok(year.indexOf(">Mood</h2>") > year.indexOf("No entries in {year}."));
});
