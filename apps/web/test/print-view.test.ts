import "./dom";
import assert from "node:assert/strict";
import test, { afterEach, beforeEach } from "node:test";
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { PrintDocument, PrintPage } from "../features/print/print-page";
import { createApiClient, type ApiClient } from "../lib/api";
import { importJournalKey } from "../lib/crypto";
import { createSealedApi, createVault, sealDay, type SealedDay, type Vault } from "../lib/vault";
import { button, renderPage } from "./page";

type StoredDay = SealedDay & { date: string; place: null };

const journal = [
  ["2024-12-31", "The last day of 2024"],
  ["2025-01-01", "**First** day of 2025"],
  ["2025-06-15", " \n "],
  ["2025-06-16", "Midsummer"],
  ["2025-12-31", "The last day of 2025"],
  ["2026-01-01", "First day of 2026"]
];
const ranges = [
  ["2025-06-16", "2025-06-16"],
  ["2025-01-01", "2025-12-31"],
  ["2024-12-31", "2025-01-01"],
  ["2000-01-01", "2099-12-31"],
  ["2025-06-15", "2025-06-15"],
  ["2025-02-01", "2025-03-01"]
];

let root: Root;
let vault: Vault;
let api: ApiClient;
let asked: string[];
let answer: (path: string) => Response | Promise<Response>;
let stored: StoredDay[];
const body = (entries: StoredDay[]) => JSON.stringify({ schemaVersion: 6, dailyEntries: entries });
const oldApi = () => new Response(body(stored));
const newApi = (path: string) => {
  const query = new URL(path, "https://nowment.test").searchParams;
  const from = query.get("from"), to = query.get("to");
  return new Response(body(from && to ? stored.filter((day) => day.date >= from && day.date <= to) : stored));
};

const freshApi = () => createSealedApi(createApiClient({
  getUserId: () => "1",
  onUnauthenticated() {},
  fetch: async (path) => { asked.push(String(path)); return answer(String(path)); }
}), vault);

beforeEach(async () => {
  asked = [];
  vault = createVault(await importJournalKey(new Uint8Array(32).fill(7)), 1);
  api = freshApi();
  stored = await Promise.all(journal.map(async ([date, content]) => ({ date, ...(await sealDay(vault, date, content)), place: null })));
  root = createRoot(document.body.appendChild(document.createElement("div")));
});

afterEach(async () => {
  await act(async () => root.unmount());
  document.body.replaceChildren();
});

const settle = () => act(async () => { await new Promise((resolve) => setTimeout(resolve, 30)); });
async function open(from: string, to: string) {
  await renderPage(root, createElement(PrintPage, { from, to }), { path: "/print", today: "2026-12-31", api });
  await settle();
}

const sheet = () => document.querySelector("article")?.innerHTML ?? "";

test("the sheet is the same whether the API answers the range or, as before, the whole journal", async () => {
  for (const [from, to] of ranges) {
    answer = oldApi;
    await open(from, to);
    const before = sheet();
    await act(async () => root.render(null));
    answer = newApi;
    await open(from, to);
    assert.equal(sheet() === before, true, `${from} to ${to}`);
    assert.equal(/role="status"|role="alert"/.test(before), false, `${from} to ${to} finished`);
  }
  assert.deepEqual(asked.slice(0, 2), Array(2).fill("/api/backup?markdown=1&from=2025-06-16&to=2025-06-16"));
});

test("another range in the same page reads its own days, and never shows the last answer as its own", async () => {
  answer = newApi;
  await open("2025-06-16", "2025-06-16");
  assert.match(sheet(), /1 day · 1 word</);
  const held = Promise.withResolvers<void>();
  answer = async (path) => { await held.promise; return newApi(path); };
  await open("2025-01-01", "2025-12-31");
  assert.match(sheet(), /Gathering your pages…/);
  assert.doesNotMatch(sheet(), /Midsummer|days? ·/);
  held.resolve();
  await settle();
  assert.match(sheet(), /3 days · 10 words</);
});

test("a download cut midway shows an error with Retry and prints nothing", async () => {
  answer = () => new Response(body(stored).slice(0, -40));
  await open("2025-01-01", "2025-12-31");
  assert.match(sheet(), /role="alert"/);
  assert.doesNotMatch(sheet(), /<h2|days? ·/);
  assert.equal(button("Print or save as PDF"), undefined);
  answer = newApi;
  await act(async () => button("Retry")?.click());
  await settle();
  assert.match(sheet(), /3 days · 10 words</);
  assert.equal(asked.length, 2);
});

test("each further batch of days leaves the days already on the sheet alone", async () => {
  const reads = [0, 0, 0];
  const days = reads.map((_, index) => ({ date: `2025-01-0${index + 1}`, words: 1, place: null, get content() { reads[index] += 1; return `Day ${index + 1}`; } }));
  const show = (shown: number) => act(async () => root.render(
    createElement(PrintDocument, { from: "2025-01-01", to: "2025-12-31", book: { days, words: 3 }, shown, newPages: false })
  ));
  for (const shown of [1, 2, 3]) await show(shown);
  assert.deepEqual(reads, [1, 1, 1]);
  assert.deepEqual([...document.querySelectorAll(".text")].map((text) => text.textContent), ["Day 1", "Day 2", "Day 3"]);
});
