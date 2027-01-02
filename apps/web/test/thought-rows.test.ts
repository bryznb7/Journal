import "./dom";
import assert from "node:assert/strict";
import test, { afterEach, beforeEach } from "node:test";
import { act, createElement, type ReactElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { ThoughtListPage, ThoughtsScreen } from "../features/thoughts/thought-list-page";
import type { Thought } from "../lib/types";
import { field, renderPage, setText } from "./page";

const TOTAL = 500;
let root: Root;
let reads: number;
let observed: { target: Element; notify(): void }[];

class FakeObserver {
  constructor(private readonly callback: (entries: { target: Element; isIntersecting: boolean }[]) => void) {}
  observe(target: Element) { observed.push({ target, notify: () => this.callback([{ target, isIntersecting: true }]) }); }
  unobserve() {}
  disconnect() {}
}

const at = (index: number, perDay: number) => new Date(Date.UTC(2026, 11, 30, 12) - Math.floor(index / perDay) * 864e5 - (index % perDay) * 1000).toISOString();

function makeThoughts(perDay: number): Thought[] {
  return Array.from({ length: TOTAL }, (_, index) => {
    const thought = { id: TOTAL - index, typeId: null, typeName: "Uncategorized", content: `Text ${TOTAL - index}`, createdAt: at(index, perDay), updatedAt: at(index, perDay) };
    return Object.defineProperty(thought, "title", { enumerable: true, get() { reads++; return `Title ${thought.id}`; } }) as unknown as Thought;
  });
}

async function show(perDay = 2, page: ReactElement = createElement(ThoughtListPage), path = "/thoughts") {
  const thoughts = makeThoughts(perDay);
  const api = async (url: string) => {
    if (url === "/api/thought-types") return [];
    if (url === "/api/thoughts") return thoughts;
    throw new Error(`Unexpected ${url}`);
  };
  await renderPage(root, page, { path, today: "2026-12-31", api });
}

const rows = () => [...document.querySelectorAll<HTMLAnchorElement>("a[data-thought-row]")];
const press = (target: EventTarget, key: string, init: KeyboardEventInit = {}) => act(async () => { target.dispatchEvent(new window.KeyboardEvent("keydown", { key, bubbles: true, cancelable: true, ...init })); });
const hrefs = () => rows().map((row) => row.getAttribute("href"));
const every = Array.from({ length: TOTAL }, (_, index) => `/thoughts/${TOTAL - index}`);

beforeEach(() => {
  localStorage.clear();
  reads = 0;
  observed = [];
  Object.defineProperty(globalThis, "IntersectionObserver", { value: FakeObserver, configurable: true });
  root = createRoot(document.body.appendChild(document.createElement("div")));
});

afterEach(async () => {
  await act(async () => root.unmount());
  document.body.replaceChildren();
  Reflect.deleteProperty(globalThis, "IntersectionObserver");
});

test("a long list mounts its first rows, counts every thought, and mounts more as they come near", async () => {
  await show();
  const first = rows().length;
  assert.ok(first >= 30 && first <= 80, `${first} rows mounted`);
  assert.deepEqual(hrefs(), every.slice(0, first));
  assert.match(document.body.textContent!, /500 thoughts, newest first/);
  assert.match(document.body.textContent!, /That is all 500 thoughts\./);
  await act(async () => observed[0].notify());
  assert.ok(rows().length > first && rows().length <= first + 40, `${rows().length} rows after scrolling`);
  assert.deepEqual(hrefs(), every.slice(0, rows().length));
});

test("typing in the search box renders no row again", async () => {
  await show();
  const before = reads;
  await setText(field("Search titles, text and tags"), "kalo");
  assert.equal(reads - before, 0);
});

test("Arrow Down and Arrow Up move through every thought, past the mounted rows", async () => {
  await show();
  await act(async () => rows()[0].focus());
  for (const href of every.slice(1)) {
    await press(document.activeElement!, "ArrowDown");
    assert.equal(document.activeElement?.getAttribute("href"), href);
  }
  await press(document.activeElement!, "ArrowUp");
  assert.equal(document.activeElement?.getAttribute("href"), every.at(-2));
});

test("find in page and printing get every row", async () => {
  await show();
  await press(document.body, "f", { ctrlKey: true });
  assert.deepEqual(hrefs(), every);
  await act(async () => root.unmount());
  root = createRoot(document.body.appendChild(document.createElement("div")));
  await show();
  assert.ok(rows().length < TOTAL);
  await act(async () => { window.dispatchEvent(new window.Event("beforeprint")); });
  assert.deepEqual(hrefs(), every);
});

test("a browser without IntersectionObserver gets every row", async () => {
  Reflect.deleteProperty(globalThis, "IntersectionObserver");
  await show();
  assert.deepEqual(hrefs(), every);
});

test("the open thought's row is mounted wherever it is in the list", async () => {
  await show(2, createElement(ThoughtsScreen, { selectedId: 3, editor: () => createElement("p") }), "/thoughts/3");
  const selected = document.querySelector("a[data-thought-row][aria-current='true']");
  assert.equal(selected?.getAttribute("href"), "/thoughts/3");
  assert.ok(rows().length < 100);
});

test("one day with hundreds of thoughts keeps one heading and is not mounted whole", async () => {
  await show(TOTAL);
  assert.ok(rows().length < 100, `${rows().length} rows mounted`);
  await press(document.body, "f", { metaKey: true });
  assert.deepEqual(hrefs(), every);
  assert.equal(document.querySelectorAll("h3[id^='thought-day-']").length, 1);
});

test("rows mounted above the view do not move it in a browser without scroll anchoring", async () => {
  await show();
  const gaps = () => observed.filter(({ target }) => target.isConnected);
  await act(async () => gaps().at(-1)!.notify());
  const last = gaps().at(-1)!;
  const inView = last.target.nextElementSibling!.querySelector("a[data-thought-row]")!;
  const height = (element: Element) => element.matches("[data-gap]") ? parseFloat((element as HTMLElement).style.height) : element.querySelectorAll("a[data-thought-row]").length * 100;
  let scrolled = 0;
  const topOf = (row: Element) => {
    let top = -scrolled, section = row.closest("[data-day]")!;
    top += [...section.querySelectorAll("a[data-thought-row]")].indexOf(row) * 100;
    while (section.previousElementSibling) { section = section.previousElementSibling; top += height(section); }
    return top;
  };
  let styles: object = document.body.style;
  while (!Object.hasOwn(styles, "overflowAnchor")) styles = Object.getPrototypeOf(styles);
  const anchoring = Object.getOwnPropertyDescriptor(styles, "overflowAnchor")!;
  Reflect.deleteProperty(styles, "overflowAnchor");
  const scroll = (_: number, by: number) => { scrolled += by; };
  const rect = window.HTMLElement.prototype.getBoundingClientRect;
  const restore = [Object.getOwnPropertyDescriptor(window.Element.prototype, "scrollBy"), Object.getOwnPropertyDescriptor(window, "scrollBy")];
  Object.defineProperty(window.Element.prototype, "scrollBy", { value: scroll, configurable: true });
  Object.defineProperty(window, "scrollBy", { value: scroll, configurable: true });
  window.HTMLElement.prototype.getBoundingClientRect = function () { const top = this.matches("a[data-thought-row]") ? topOf(this) : 0; return { top, bottom: top + 100, height: 100 } as DOMRect; };
  try {
    scrolled = topOf(inView);
    await act(async () => last.notify());
    assert.equal(last.target.isConnected, false);
    assert.equal(topOf(inView), 0);
  } finally {
    Object.defineProperty(styles, "overflowAnchor", anchoring);
    window.HTMLElement.prototype.getBoundingClientRect = rect;
    [window.Element.prototype, window].forEach((target, index) => restore[index] ? Object.defineProperty(target, "scrollBy", restore[index]!) : Reflect.deleteProperty(target, "scrollBy"));
  }
});

test("a screen reader is told how many thoughts each space stands for", async () => {
  await show();
  const told = () => [...document.querySelectorAll("[data-gap]")].reduce((sum, gap) => sum + Number(gap.textContent!.match(/^(\d+) more thoughts?$/)![1]), 0);
  assert.equal(rows().length + told(), TOTAL);
  await act(async () => observed.at(-1)!.notify());
  assert.equal(rows().length + told(), TOTAL);
});
