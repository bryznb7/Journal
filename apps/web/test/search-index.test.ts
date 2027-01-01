import assert from "node:assert/strict";
import test from "node:test";
import { indexJournal, searchJournal, type LocalSearchFilters } from "../lib/local-search";
import type { PlainBackup } from "../lib/snapshot";
import { referenceSearch } from "./reference-search";

const ALPHABETS = [
  ["a", "b", "A", " "],
  ["a", "b", "c", "k", "s", "B", "1", " ", " ", "#", "_", "-", ".", "\n"],
  ["i", "İ", "I", "ı", "ß", "ẞ", "Σ", "ς", "σ", "ſ", "K", "k", "\u0301", "\u0345", "ι", " ", " ", "#", "’"],
  ["今", "天", "，", "散", "步", "。", "あ", "𠮷", "𐐀", "𐐨", "𝟙", "😀", " ", "#", "\ud801", "\udc00", "\ufeff", "a"]
];

function randomFrom(seed: number) {
  let state = seed;
  const below = (limit: number) => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    return Math.floor((state / 2 ** 32) * limit);
  };
  return { below, pick: <T>(items: readonly T[]) => items[below(items.length)] };
}

function randomJournal({ below, pick }: ReturnType<typeof randomFrom>, alphabet: string[]): PlainBackup {
  const text = (most: number) => Array.from({ length: below(most + 1) }, () => pick(alphabet)).join("");
  const time = () => `2026-0${1 + below(3)}-0${1 + below(3)}T${pick(["00", "12", "23"])}:30:00Z`;
  const place = () => below(3) ? null : { lat: null, lon: null, accuracy: null, label: text(6) };
  return {
    schemaVersion: 5, exportedAt: "", settings: { appearanceMode: "system", accentColor: "green", birthDate: null },
    dailyEntries: Array.from({ length: below(70) }, (_, index) => ({ date: `2026-0${1 + (index % 3)}-${10 + Math.floor(index / 3)}`, content: text(40), place: place(), createdAt: time(), updatedAt: time() })),
    thoughtTypes: [{ id: 1, name: text(4) }, { id: 2, name: text(8) }],
    thoughts: Array.from({ length: below(70) }, (_, id) => ({ id, typeId: pick([null, 1, 2, 3]), title: below(2) ? null : text(8), content: text(25), place: place(), createdAt: time(), updatedAt: time() })),
    wishlistItems: Array.from({ length: below(15) }, (_, id) => ({
      id, title: text(6), notes: text(10), timeframe: "custom", category: text(4), progress: 0, startsOn: "2026-01-02", endsOn: "2026-02-02",
      completedAt: null, droppedAt: null, createdAt: time(), updatedAt: time()
    }))
  };
}

test("every kind of query finds exactly what reading the whole journal finds, in the same order", async () => {
  let found = 0;
  for (let seed = 1; seed <= 80; seed++) {
    const random = randomFrom(seed);
    const { below, pick } = random;
    const alphabet = ALPHABETS[seed % ALPHABETS.length];
    const journal = randomJournal(random, alphabet);
    const index = await indexJournal(journal);
    const written = [...journal.dailyEntries.map((entry) => entry.content), ...journal.thoughts.map((thought) => thought.content), "uncategorized"];
    const typed = (most: number) => Array.from({ length: 1 + below(most) }, () => pick(alphabet)).join("");
    const copied = (most: number) => { const text = pick(written); const from = below(text.length); return text.slice(from, from + 1 + below(most)); };
    const queries = [
      () => typed(3), () => copied(3), () => copied(12), () => `${copied(3)} ${copied(3)}`, () => copied(8).toUpperCase(),
      () => `#${copied(3)}`, () => `#${copied(2)} ${copied(3)}`, () => Array.from({ length: 30 + below(40) }, () => copied(2)).join(" "),
      () => typed(4).repeat(60).slice(0, 198 + below(5))
    ];
    for (let round = 0; round < 45; round++) {
      const query = queries[round % queries.length]();
      const filters: LocalSearchFilters = {
        section: pick([null, null, "journal", "thoughts", "wishlist"]), from: pick([null, null, "2026-02-02", "2026-03-01"]),
        timeZone: pick(["UTC", "Asia/Taipei", "America/Los_Angeles"]), today: "2026-02-01"
      };
      const expected = referenceSearch(journal, query, filters);
      assert.deepEqual(searchJournal(index, query, filters), expected, `seed ${seed}, query ${JSON.stringify(query)}, ${JSON.stringify(filters)}`);
      found += expected.journal.length + expected.thoughts.length + expected.wishlist.length;
    }
  }
  assert.ok(found > 3_000, `the queries found ${found} results`);
});

test("a journal with tens of thousands of different words finds each of them", async () => {
  const random = randomFrom(7);
  const word = () => Array.from({ length: 6 }, () => random.pick("abcdefghijklmnop".split(""))).join("");
  const journal: PlainBackup = { ...randomJournal(random, ALPHABETS[0]), dailyEntries: Array.from({ length: 200 }, (_, day) => ({ date: `day ${day}`, content: Array.from({ length: 150 }, word).join(" "), place: null, createdAt: "", updatedAt: String(day) })) };
  const index = await indexJournal(journal);
  const filters: LocalSearchFilters = { section: "journal", from: null, timeZone: "UTC", today: "2026-02-01" };
  for (const { content } of journal.dailyEntries.slice(0, 40)) {
    for (const query of [content.slice(0, 6), content.slice(100, 103), content.slice(-9)]) assert.deepEqual(searchJournal(index, query, filters), referenceSearch(journal, query, filters), query);
  }
});

test("indexing a long journal leaves room for other work, and the same journal is indexed once", async () => {
  const journal: PlainBackup = { ...randomJournal(randomFrom(3), ALPHABETS[0]), dailyEntries: Array.from({ length: 3000 }, (_, day) => ({ date: `day ${day}`, content: `word${day % 50} `.repeat(300), place: null, createdAt: "", updatedAt: "" })) };
  let turns = 0;
  const counting = setInterval(() => { turns++; }, 1);
  const first = indexJournal(journal);
  assert.equal(indexJournal(journal), first);
  await first;
  clearInterval(counting);
  assert.ok(turns >= 2, `other work ran ${turns} times`);
});
