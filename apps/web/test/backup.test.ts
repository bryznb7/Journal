import assert from "node:assert/strict";
import test from "node:test";
import { backupFileError, backupPreview, loadMarkdownDocument, MAX_DAY_BYTES, NOT_A_BACKUP, readPlainBackup, sealBackup } from "../lib/backup";
import { aad, importJournalKey, open } from "../lib/crypto";
import { openBackup } from "../lib/snapshot";
import { createVault } from "../lib/vault";

test("backup preview requires four arrays and returns only their counts", () => {
  assert.deepEqual(backupPreview({ dailyEntries: [{}], thoughtTypes: [{}, {}], thoughts: [], wishlistItems: [{}, {}, {}], extra: [1] }), {
    dailyEntries: 1, thoughtTypes: 2, thoughts: 0, wishlistItems: 3
  });
  for (const value of [null, [], "backup", {}, { dailyEntries: [], thoughtTypes: [], thoughts: [], wishlistItems: null }]) {
    assert.throws(() => backupPreview(value), /all four data arrays/);
  }
});

test("AC-2 loadMarkdownDocument requests the journal-only export", async () => {
  const paths: string[] = [];
  const doc = { schemaVersion: 4, dailyEntries: [] };
  const api = (async (path: string) => { paths.push(path); return doc; }) as never;
  assert.deepEqual(await loadMarkdownDocument(api), { doc });
  assert.deepEqual(paths, ["/api/backup?markdown=1"]);
});

test("loadMarkdownDocument asks for a range of days only when it is given one", async () => {
  const paths: string[] = [];
  const api = (async (path: string) => { paths.push(path); return { schemaVersion: 6, dailyEntries: [] }; }) as never;
  await loadMarkdownDocument(api, undefined, { from: "2026-12-31", to: "2027-01-01" });
  assert.deepEqual(paths, ["/api/backup?markdown=1&from=2026-12-31&to=2027-01-01"]);
});

test("AC-2 loadMarkdownDocument returns the error message or a fallback", async () => {
  const fail = (error: Error) => (async () => { throw error; }) as never;
  assert.deepEqual(await loadMarkdownDocument(fail(new Error("x"))), { error: "x" });
  assert.deepEqual(await loadMarkdownDocument(fail(new Error(""))), { error: "Unable to load entries." });
});

test("loadMarkdownDocument passes an abort signal through to the request", async () => {
  const inits: (RequestInit | undefined)[] = [];
  const api = (async (_path: string, init?: RequestInit) => { inits.push(init); return { schemaVersion: 4, dailyEntries: [] }; }) as never;
  const controller = new AbortController();
  await loadMarkdownDocument(api, controller.signal);
  await loadMarkdownDocument(api);
  assert.equal(inits[0]?.signal, controller.signal);
  assert.equal(inits[1], undefined);
});

const v4 = () => ({
  schemaVersion: 4, exportedAt: "2026-12-01T00:00:00Z",
  settings: { appearanceMode: "dark", accentColor: "blue", birthDate: "1990-05-01" },
  dailyEntries: [{ date: "2026-11-30", content: "Two words", createdAt: "2026-11-30T08:00:00Z", updatedAt: "2026-11-30T09:00:00Z" }],
  thoughtTypes: [{ id: 3, name: "Idea" }],
  thoughts: [{ id: 5, typeId: 3, title: "", content: "Plant tulips", createdAt: "2026-11-01T00:00:00Z", updatedAt: "2026-11-01T00:00:00Z" }],
  wishlistItems: [{ id: 7, title: "Trip", notes: "", timeframe: "custom", category: " Travel ", progress: 40, startsOn: "2026-01-01", endsOn: "2026-02-01", completedAt: null, droppedAt: null, createdAt: "2026-01-01T00:00:00Z", updatedAt: "2026-01-01T00:00:00Z" }]
});

const v5 = () => ({
  ...v4(), schemaVersion: 5,
  dailyEntries: [{ ...v4().dailyEntries[0], place: { lat: 51.47871, lon: -0.29559, accuracy: 35.4, label: " Kew Gardens " } }],
  thoughts: [{ ...v4().thoughts[0], place: { lat: null, lon: null, accuracy: null, label: "Library" } }]
});

test("a plain backup is read as schema 5, trimming categories and keeping settings", () => {
  const plain = readPlainBackup(v4());
  assert.equal(plain.schemaVersion, 5);
  assert.equal(plain.dailyEntries[0].place, null);
  assert.equal(plain.thoughts[0].place, null);
  assert.deepEqual(plain.settings, { appearanceMode: "dark", accentColor: "blue", birthDate: "1990-05-01" });
  assert.equal(plain.wishlistItems[0].category, "Travel");
  assert.equal(plain.thoughts[0].title, "");
});

test("schema 1 and 2 backups get default settings, and schema 1 goals become custom with a category and progress", () => {
  const one = readPlainBackup({
    schemaVersion: 1, exportedAt: "2026-01-01T00:00:00Z", dailyEntries: [], thoughtTypes: [], thoughts: [],
    wishlistItems: [{ id: 1, title: "Read", notes: "", timeframe: "week", startsOn: "2026-01-05", endsOn: "2026-01-11", completedAt: "2026-01-10T00:00:00Z", createdAt: "2026-01-01T00:00:00Z", updatedAt: "2026-01-01T00:00:00Z" }]
  });
  assert.deepEqual(one.settings, { appearanceMode: "system", accentColor: "green", birthDate: null });
  assert.deepEqual([one.wishlistItems[0].timeframe, one.wishlistItems[0].category, one.wishlistItems[0].progress, one.wishlistItems[0].droppedAt], ["custom", "Uncategorized", 100, null]);
  const two = readPlainBackup({ ...v4(), schemaVersion: 2, settings: { appearanceMode: "light", accentColor: "gold" } });
  assert.equal(two.settings.birthDate, null);
  const year = readPlainBackup({ ...v4(), wishlistItems: [{ ...v4().wishlistItems[0], timeframe: "year", startsOn: "2024-03-01", endsOn: "2025-02-28" }] });
  assert.equal(year.wishlistItems[0].timeframe, "custom");
});

test("a backup Nowment cannot restore is refused with the reason", () => {
  const refuse = (value: unknown, message: RegExp) => assert.throws(() => readPlainBackup(value), message);
  refuse({ ...v4(), schemaVersion: 6 }, /Unsupported backup schema/);
  refuse({ ...v5(), dailyEntries: [{ ...v5().dailyEntries[0], place: "Kew" }] }, /invalid place/);
  refuse({ ...v5(), dailyEntries: [{ ...v5().dailyEntries[0], place: { lat: 91, lon: 0, accuracy: 1, label: "" } }] }, /invalid place/);
  refuse({ ...v5(), thoughts: [{ ...v5().thoughts[0], place: { lat: null, lon: null, accuracy: null, label: "" } }] }, /invalid place/);
  refuse({ ...v5(), thoughts: [{ ...v5().thoughts[0], place: { lat: null, lon: null, accuracy: null, label: "x".repeat(201) } }] }, /invalid place/);
  const noPlace: Record<string, unknown> = { ...v5().dailyEntries[0] };
  delete noPlace.place;
  refuse({ ...v5(), dailyEntries: [noPlace] }, /invalid place/);
  refuse({ ...v4(), extra: 1 }, /Unsupported backup schema/);
  refuse({ ...v4(), thoughtTypes: [{ id: 1, name: "Idea" }, { id: 2, name: "IDEA" }] }, /duplicate or invalid thought types/);
  refuse({ ...v4(), thoughtTypes: [{ id: 1, name: " Idea" }] }, /duplicate or invalid thought types/);
  refuse({ ...v4(), wishlistItems: [{ ...v4().wishlistItems[0], timeframe: "week" }] }, /invalid goal/);
  refuse({ ...v4(), dailyEntries: [{ ...v4().dailyEntries[0], content: "x".repeat(MAX_DAY_BYTES + 1) }] }, /too long or invalid/);
  refuse({ ...v4(), thoughts: [{ ...v4().thoughts[0], title: "t".repeat(201) }] }, /invalid thought title/);
});

test("a schema 5 backup keeps places and seals them bound to their day or to thoughts", async () => {
  const key = await importJournalKey(new Uint8Array(32).fill(9));
  const vault = createVault(key, 4);
  const plain = readPlainBackup(v5());
  assert.deepEqual(plain.dailyEntries[0].place, { lat: 51.4787, lon: -0.2956, accuracy: 35, label: "Kew Gardens" });
  assert.deepEqual(plain.thoughts[0].place, { lat: null, lon: null, accuracy: null, label: "Library" });
  const sealed = await sealBackup(vault, plain);
  assert.equal(sealed.schemaVersion, 6);
  assert.deepEqual(JSON.parse(await open(key, aad(4, "place", "2026-11-30"), String(sealed.dailyEntries[0].place))), plain.dailyEntries[0].place);
  assert.deepEqual(JSON.parse(await open(key, aad(4, "place", "thought"), String(sealed.thoughts[0].place))), plain.thoughts[0].place);
  const opened = await openBackup(vault, sealed);
  assert.deepEqual(opened.dailyEntries, plain.dailyEntries);
  assert.deepEqual(opened.thoughts[0].place, plain.thoughts[0].place);
  await assert.rejects(openBackup(vault, { ...sealed, dailyEntries: [{ ...sealed.dailyEntries[0], date: "2026-11-29" }] }));
});

test("sealing a backup encrypts every text field and counts words", async () => {
  const key = await importJournalKey(new Uint8Array(32).fill(9));
  const vault = createVault(key, 4);
  const sealed = await sealBackup(vault, readPlainBackup(v4()));
  assert.equal(sealed.schemaVersion, 6);
  const [day] = sealed.dailyEntries;
  assert.equal(day.words, 2);
  assert.equal(await open(key, aad(4, "journal", "2026-11-30"), day.content), "Two words");
  assert.equal(await open(key, aad(4, "journal-excerpt", "2026-11-30"), day.excerpt), "Two words");
  assert.equal(await open(key, aad(4, "type"), sealed.thoughtTypes[0].name), "Idea");
  assert.equal(sealed.thoughts[0].title, null);
  assert.equal(await open(key, aad(4, "wish-category"), sealed.wishlistItems[0].category), "Travel");
  assert.equal(sealed.wishlistItems[0].notes, "");
  const plain = await openBackup(vault, sealed);
  assert.deepEqual(plain.dailyEntries, readPlainBackup(v4()).dailyEntries);
});

test("a file that is not a Nowment backup gets one plain message", () => {
  assert.equal(backupFileError(new SyntaxError("Unexpected token")), NOT_A_BACKUP);
  assert.equal(backupFileError(new Error("Unsupported backup schema.")), NOT_A_BACKUP);
  assert.equal(backupFileError("nope"), NOT_A_BACKUP);
  assert.equal(backupFileError(new Error("Backup contains an invalid goal.")), "Backup contains an invalid goal.");
  assert.equal(NOT_A_BACKUP, "This file isn't a Nowment backup. Choose the file you downloaded from Nowment's Backup and restore.");
});
