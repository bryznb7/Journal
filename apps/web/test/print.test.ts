import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { PrintDocument, PrintPage } from "../features/print/print-page";
import { partsDate } from "../features/settings/settings-model";
import { countWords, emptyRangeText, parsePrintRange, printBook, printChoiceRange, printHref, printTitle, yearRange, type PrintChoice } from "../lib/print";
import type { BackupDocument } from "../lib/types";

const TODAY = "2026-12-08";
const doc = (entries: [string, string][]): BackupDocument => ({ schemaVersion: 4, dailyEntries: entries.map(([date, content]) => ({ date, content })) });
const parts = (day: string, month: string, year: string) => partsDate({ day, month, year }, TODAY);
const choose = (choice: PrintChoice, input: Partial<{ year: string; from: ReturnType<typeof parts>; to: ReturnType<typeof parts> }> = {}) =>
  printChoiceRange(choice, { year: "", from: null, to: null, ...input }, TODAY);

test("the print URL carries an inclusive range that reads back unchanged", () => {
  assert.deepEqual(yearRange(2026), { from: "2026-01-01", to: "2026-12-31" });
  assert.deepEqual(yearRange(1), { from: "0001-01-01", to: "0001-12-31" });
  const href = printHref({ from: "2024-02-29", to: "2026-06-09" });
  assert.equal(href, "/print?from=2024-02-29&to=2026-06-09");
  const query = new URL(href, "http://dearo.test").searchParams;
  assert.deepEqual(parsePrintRange(query.get("from") ?? undefined, query.get("to") ?? undefined), { range: { from: "2024-02-29", to: "2026-06-09" } });
  assert.deepEqual(parsePrintRange("2026-09-02", "2026-09-02"), { range: { from: "2026-09-02", to: "2026-09-02" } });
  assert.deepEqual(parsePrintRange("2026-01-01", "2099-12-31"), { range: { from: "2026-01-01", to: "2099-12-31" } });
});

test("a print URL without both real dates in order is refused", () => {
  assert.deepEqual(parsePrintRange(undefined, "2026-12-31"), { problem: "missing" });
  assert.deepEqual(parsePrintRange("2026-01-01", ""), { problem: "missing" });
  assert.deepEqual(parsePrintRange([], "2026-12-31"), { problem: "missing" });
  for (const bad of ["2025-02-29", "2026-02-30", "2026-13-01", "2026-1-1", "26-01-01", "2026-01-01T00:00", "today"]) {
    assert.deepEqual(parsePrintRange(bad, "2026-12-31"), { problem: "invalid" }, bad);
  }
  assert.deepEqual(parsePrintRange("2024-02-29", "2024-02-29"), { range: { from: "2024-02-29", to: "2024-02-29" } });
  assert.deepEqual(parsePrintRange("2026-09-03", "2026-09-02"), { problem: "order" });
  assert.deepEqual(parsePrintRange(["2026-01-01", "2027-01-01"], ["2026-03-01", "2025-01-01"]), { range: { from: "2026-01-01", to: "2026-03-01" } });
});

test("the print title names the range for the PDF file name", () => {
  assert.equal(printTitle("2026-01-01", "2026-12-31"), "Nowment journal – 2026");
  assert.equal(printTitle("2026-03-03", "2026-06-09"), "Nowment journal – 3 March to 9 June 2026");
  assert.equal(printTitle("2026-06-09", "2026-03-03"), "Print – Nowment");
  assert.equal(printTitle(undefined, undefined), "Print – Nowment");
});

test("the Settings choices turn into ranges, and wrong input names its field", () => {
  assert.deepEqual(choose("this-year"), { range: { from: "2026-01-01", to: "2026-12-31" } });
  assert.deepEqual(choose("last-year"), { range: { from: "2025-01-01", to: "2025-12-31" } });
  assert.deepEqual(choose("year", { year: " 2019 " }), { range: { from: "2019-01-01", to: "2019-12-31" } });
  assert.deepEqual(choose("year", { year: "2026" }), { range: { from: "2026-01-01", to: "2026-12-31" } });
  assert.deepEqual(choose("year"), { errors: { year: "Enter a year." } });
  assert.deepEqual(choose("year", { year: "26" }), { errors: { year: "Enter the year as four digits." } });
  assert.deepEqual(choose("year", { year: "2027" }), { errors: { year: "Enter a year that isn't after this one." } });
  assert.deepEqual(choose("dates", { from: parts("1", "9", "2026"), to: parts("30", "9", "2026") }), { range: { from: "2026-09-01", to: "2026-09-30" } });
  assert.deepEqual(choose("dates", { from: parts("29", "2", "2024"), to: parts("29", "2", "2024") }), { range: { from: "2024-02-29", to: "2024-02-29" } });
  assert.deepEqual(choose("dates"), { errors: { from: "Enter the first day.", to: "Enter the last day." } });
  assert.deepEqual(choose("dates", { from: parts("29", "2", "2025"), to: parts("8", "12", "2026") }), { errors: { from: "Enter a real date." } });
  assert.deepEqual(choose("dates", { from: parts("1", "1", "2026"), to: parts("1", "", "2026") }), { errors: { to: "Enter a day, a month and a year." } });
  assert.deepEqual(choose("dates", { from: parts("1", "1", "2026"), to: parts("9", "12", "2026") }), { errors: { to: "Enter a date that isn't after today." } });
  assert.deepEqual(choose("dates", { from: parts("2", "9", "2026"), to: parts("1", "9", "2026") }), { errors: { to: "Enter a last day that isn't before the first day." } });
});

test("words are counted on the blank set Go uses, so the title page agrees with the year review", () => {
  assert.equal(countWords(""), 0);
  assert.equal(countWords(" \n\t \u0085﻿　"), 0);
  assert.equal(countWords("one two\u0085three﻿four five six"), 6);
  assert.equal(countWords("  **Rain** all afternoon.  "), 3);
});

test("the book holds the written days of the range, oldest first, ends included", () => {
  const journal = doc([
    ["2026-09-30", "Last day of September"],
    ["2026-08-31", "Before the range"],
    ["2026-09-02", "Synthetic journal search marker."],
    ["2026-09-05", " \n\u0085﻿ "],
    ["2026-09-01", "First day"],
    ["2026-10-01", "After the range"]
  ]);
  const book = printBook(journal, { from: "2026-09-01", to: "2026-09-30" });
  assert.deepEqual(book.days.map((day) => day.date), ["2026-09-01", "2026-09-02", "2026-09-30"]);
  assert.deepEqual(book.days.map((day) => day.words), [2, 4, 4]);
  assert.equal(book.words, 10);
  assert.deepEqual(printBook(journal, { from: "2026-09-03", to: "2026-09-29" }), { days: [], words: 0 });
  assert.deepEqual(printBook(doc([]), yearRange(2026)), { days: [], words: 0 });
  const leap = doc([["2024-02-28", "a"], ["2024-02-29", "leap day"], ["2024-03-01", "c"]]);
  assert.deepEqual(printBook(leap, { from: "2024-02-29", to: "2024-02-29" }).days.map((day) => day.content), ["leap day"]);
});

test("a printed day keeps its place", () => {
  const place = { lat: null, lon: null, accuracy: null, label: "Grandma's house" };
  const book = printBook({ schemaVersion: 5, dailyEntries: [{ date: "2026-09-01", content: "Lunch", place }, { date: "2026-09-02", content: "Rain" }] }, { from: "2026-09-01", to: "2026-09-30" });
  assert.deepEqual(book.days.map((day) => day.place), [place, null]);
});

test("an empty range says what was empty in words", () => {
  assert.equal(emptyRangeText({ from: "2026-03-03", to: "2026-06-09" }), "Nothing written from 3 March to 9 June 2026.");
  assert.equal(emptyRangeText(yearRange(2025)), "Nothing written in 2025.");
  assert.equal(emptyRangeText({ from: "2016-01-01", to: "2025-12-31" }), "Nothing written from 2016 to 2025.");
  assert.equal(emptyRangeText({ from: "2026-09-03", to: "2026-09-03" }), "Nothing written on 3 September 2026.");
});

test("the print document opens with a title page, then each day under its full date as Markdown", () => {
  const journal = doc([
    ["2026-09-02", "**Rain** all afternoon. See [the forecast](https://example.com/rain).\n\n# Evening\n<script>alert(1)</script>"],
    ["2026-09-01", "First day"]
  ]);
  const book = printBook(journal, { from: "2026-09-01", to: "2026-09-30" });
  const html = renderToStaticMarkup(createElement(PrintDocument, { from: "2026-09-01", to: "2026-09-30", book, shown: Infinity, newPages: false }));
  assert.match(html, /^<article class="leaf sheet ">/);
  assert.match(html, /<header class="titlePage"><h1 class="title" tabindex="-1">Nowment journal<\/h1><p class="span">1 to 30 September 2026<\/p><p class="totals">2 days · 11 words<\/p><\/header>/);
  assert.equal(html.match(/<h1/g)?.length, 1);
  assert.deepEqual([...html.matchAll(/<h2 class="dayTitle">([^<]*)<\/h2>/g)].map((match) => match[1]), ["Tuesday 1 September 2026", "Wednesday 2 September 2026"]);
  assert.ok(html.includes("<strong>Rain</strong> all afternoon."));
  assert.ok(html.includes('<span class="link-address"> (https://example.com/rain)</span>'));
  assert.ok(html.includes("<h3>Evening</h3>"));
  assert.ok(html.includes("&lt;script&gt;alert(1)&lt;/script&gt;") && !html.includes("<script"));
  assert.ok(html.indexOf("Tuesday 1 September") < html.indexOf("Wednesday 2 September"));
});

test("the print document renders only the days shown so far, and marks new pages when asked", () => {
  const journal = doc(Array.from({ length: 5 }, (_, index) => [`2026-01-0${index + 1}`, `Day ${index + 1}`] as [string, string]));
  const book = printBook(journal, yearRange(2026));
  const html = renderToStaticMarkup(createElement(PrintDocument, { from: "2026-01-01", to: "2026-12-31", book, shown: 2, newPages: true }));
  assert.match(html, /^<article class="leaf sheet newPages">/);
  assert.equal(html.match(/<h2/g)?.length, 2);
  assert.ok(html.includes("5 days · 10 words"));
  const loading = renderToStaticMarkup(createElement(PrintDocument, { from: "2026-01-01", to: "2026-12-31", book: null, shown: 40, newPages: false }, createElement("p", { role: "status" }, "Gathering your pages…")));
  assert.ok(loading.includes("<p class=\"span\">2026</p></header><p role=\"status\">Gathering your pages…</p>"));
  assert.ok(!loading.includes("totals") && !loading.includes("<h2"));
});

test("a print link that cannot be read says why and offers Settings, without loading anything", () => {
  const render = (from?: string, to?: string) => renderToStaticMarkup(createElement(PrintPage, { from, to }));
  assert.match(render(), /<h1[^>]*>Print or save as PDF<\/h1><p class="problem">This print link needs a first and a last day\.<\/p><a class="button-link primary" href="\/settings#print">Choose the days<\/a>/);
  assert.ok(render("2025-02-29", "2025-03-01").includes("This print link has a date that doesn&#x27;t exist."));
  assert.ok(render("2026-03-02", "2026-03-01").includes("This print link&#x27;s first day comes after its last day."));
});

test("the print view keeps the toolbar off paper and renders every day before printing", () => {
  const source = readFileSync(new URL("../features/print/print-page.tsx", import.meta.url), "utf8");
  const css = readFileSync(new URL("../features/print/print-page.module.css", import.meta.url), "utf8");
  const print = css.slice(css.indexOf("@media print {"));
  assert.match(print, /\.toolbar \{\s*display: none;/);
  assert.match(print, /\.newPages \.day \+ \.day \{[^}]*break-before: page;/);
  assert.match(print, /\.day \{[^}]*content-visibility: visible;/);
  assert.match(css, /^\.day \{[^}]*content-visibility: auto;/m);
  assert.match(source, /const print = \(\) => \{\s*flushSync\(\(\) => setShown\(Infinity\)\);\s*window\.print\(\);/);
  assert.match(source, /window\.addEventListener\("beforeprint", everything\)/);
  assert.equal(source.match(/className=\{`primary /g)?.length, 1);
  assert.ok(source.includes(">{icons.print}Print or save as PDF</button>"));
});
