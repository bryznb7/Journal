import assert from "node:assert/strict";
import { deflateRawSync } from "node:zlib";
import test from "node:test";
import { readImportFiles, reasons, pickTooLarge } from "../lib/journal-import";
import { EntryError, listZip, PickError, zipMessages, zipReader, type ZipItem } from "../lib/zip";
import { zipBlob } from "./zip-fixture";

const today = "2026-12-07";
const readZipItem = (blob: Blob, item: ZipItem, take: (count: number) => void) => zipReader(blob, [item])(item, take);
const MiB = 1024 * 1024;
const read = (path: string, blob: Blob) => readImportFiles([{ path, blob }], { today, timeZone: "UTC" });

test("stored and deflated entries are read, and folders, hidden and __MACOSX paths are skipped silently", async () => {
  const blob = zipBlob([
    { name: "notes/", data: "", method: 0 },
    { name: "notes/2024-01-05.md", data: "Stored day.", method: 0 },
    { name: "notes/2024-01-06.md", data: "Deflated day.\n".repeat(50) },
    { name: "__MACOSX/notes/._2024-01-07.md", data: "resource fork" },
    { name: ".hidden/2024-01-08.md", data: "hidden" },
    { name: "notes/.trash/2024-01-09.md", data: "trashed" }
  ]);
  const items = await listZip(blob);
  assert.deepEqual(items.map((item) => [item.name, item.method]), [["notes/", 0], ["notes/2024-01-05.md", 0], ["notes/2024-01-06.md", 8], ["__MACOSX/notes/._2024-01-07.md", 8], [".hidden/2024-01-08.md", 8], ["notes/.trash/2024-01-09.md", 8]]);
  const reading = await read("export.zip", blob);
  assert.deepEqual(reading.days, [
    { date: "2024-01-05", content: "Stored day." },
    { date: "2024-01-06", content: "Deflated day.\n".repeat(50).trim() }
  ]);
  assert.deepEqual(reading.notImported, []);
  assert.equal(reading.otherFiles, 0);
  assert.deepEqual(reading.sources.text, { files: 2 });
});

test("unsafe names, nested zips, encrypted entries and unknown methods are listed with their reasons", async () => {
  const reading = await read("export.zip", zipBlob([
    { name: "../2024-01-01.md", data: "escape" },
    { name: "/2024-01-02.md", data: "absolute" },
    { name: "C:2024-01-03.md", data: "drive" },
    { name: "notes\\2024-01-04.md", data: "backslash" },
    { name: "inner.zip", data: "PK" },
    { name: "2024-01-05.md", data: "secret", flags: 1 },
    { name: "2024-01-06.md", data: "bzip2", method: 12, raw: new Uint8Array([1, 2, 3]) },
    { name: "photo.jpg", data: new Uint8Array([0xff, 0xd8, 0xff]) }
  ]));
  assert.deepEqual(reading.notImported, [
    { name: "export.zip/../2024-01-01.md", reason: reasons.unsafe },
    { name: "export.zip//2024-01-02.md", reason: reasons.unsafe },
    { name: "export.zip/C:2024-01-03.md", reason: reasons.unsafe },
    { name: "export.zip/notes\\2024-01-04.md", reason: reasons.unsafe },
    { name: "export.zip/inner.zip", reason: "Archives inside archives are not read" },
    { name: "export.zip/2024-01-05.md", reason: "Encrypted" },
    { name: "export.zip/2024-01-06.md", reason: "Compressed in a way Nowment cannot read" }
  ]);
  assert.equal(reasons.unsafe, "Unsafe file name");
  assert.equal(reading.otherFiles, 1);
  assert.deepEqual(reading.days, []);
});

test("a zip bomb is listed by its declared size, and a lying header stops inflating at the declared size", async () => {
  const zeros = new Uint8Array(9 * MiB);
  const bomb = new Uint8Array(deflateRawSync(zeros));
  assert.ok(bomb.length < 20 * 1024, `the bomb is ${bomb.length} bytes`);
  const honest = await read("bomb.zip", zipBlob([{ name: "2024-01-01.md", data: zeros, raw: bomb }]));
  assert.deepEqual(honest.notImported, [{ name: "bomb.zip/2024-01-01.md", reason: "Larger than 8 MiB" }]);

  const lying = zipBlob([{ name: "2024-01-01.md", data: zeros, raw: bomb, size: 1000 }]);
  const [item] = await listZip(lying);
  let taken = 0;
  await assert.rejects(readZipItem(lying, item, (bytes) => { taken += bytes; }), (error: unknown) => error instanceof EntryError && error.message === "Damaged");
  assert.ok(taken <= 1000, `inflated ${taken} bytes past the declared size`);
  const listed = await read("bomb.zip", lying);
  assert.deepEqual(listed.notImported, [{ name: "bomb.zip/2024-01-01.md", reason: "Damaged" }]);
});

test("a declared size is never allocated before the inflated bytes arrive", async () => {
  const lying = zipBlob([{ name: "2024-01-01.json", data: "{}" }]);
  const [item] = await listZip(lying);
  let taken = 0;
  await assert.rejects(readZipItem(lying, { ...item, size: 2 ** 40 }, (bytes) => { taken += bytes; }), (error: unknown) => error instanceof EntryError && error.message === "Damaged");
  assert.equal(taken, 2);
  const large = new Uint8Array(3 * MiB).map((_, index) => index % 251);
  const big = zipBlob([{ name: "2024-01-02.json", data: large }]);
  const [whole] = await listZip(big);
  assert.deepEqual(await readZipItem(big, whole, () => {}), large);
});

test("damaged entries are listed and the rest of the archive is still read", async () => {
  const reading = await read("export.zip", zipBlob([
    { name: "2024-01-01.md", data: "x", raw: new Uint8Array([0xff, 0xff, 0xff, 0xff]) },
    { name: "2024-01-02.md", data: "stored", method: 0, size: 99 },
    { name: "2024-01-03.md", data: "short", size: 2 },
    { name: "2024-01-04.md", data: "Still here." }
  ]));
  assert.deepEqual(reading.notImported.map((item) => item.reason), ["Damaged", "Damaged", "Damaged"]);
  assert.deepEqual(reading.days, [{ date: "2024-01-04", content: "Still here." }]);
});

test("a pick over 200 MiB of text is refused as a whole", async () => {
  const large = { size: 150 * MiB, arrayBuffer: async () => new TextEncoder().encode("{}").buffer } as unknown as Blob;
  await assert.rejects(readImportFiles([{ path: "a.json", blob: large }, { path: "b.json", blob: large }], { today }), (error: unknown) => error instanceof PickError && error.message === pickTooLarge);
  assert.equal(pickTooLarge, "These files hold more than 200 MiB of text. Choose fewer files.");
  const loose = await readImportFiles([{ path: "big.md", blob: { size: 8 * MiB + 1 } as unknown as Blob }, { path: "huge.json", blob: { size: 200 * MiB + 1 } as unknown as Blob }], { today });
  assert.deepEqual(loose.notImported, [{ name: "big.md", reason: "Larger than 8 MiB" }, { name: "huge.json", reason: "Larger than 200 MiB" }]);
});

test("a zip with more than 50,000 entries or no central directory is refused", async () => {
  await assert.rejects(listZip(zipBlob([], { count: 50_001 })), (error: unknown) => error instanceof PickError && error.message === "This zip holds more than 50,000 files.");
  await assert.doesNotReject(listZip(zipBlob([], { count: 0 })));
  for (const blob of [new Blob(["not a zip at all"]), new Blob([new Uint8Array(30)])]) {
    await assert.rejects(listZip(blob), (error: unknown) => error instanceof PickError && error.message === zipMessages.unreadable);
  }
  const whole = zipBlob([{ name: "2024-01-01.md", data: "x" }]);
  await assert.rejects(read("cut.zip", whole.slice(40)), (error: unknown) => error instanceof PickError && error.message === zipMessages.unreadable);
  assert.equal(zipMessages.unreadable, "This file is not a zip archive Nowment can read.");
});

test("a zip64 archive is read through its locator and extra fields", async () => {
  const blob = zipBlob([
    { name: "2024-02-01.md", data: "Zip64 day one." },
    { name: "2024-02-02.md", data: "Zip64 day two.", method: 0 }
  ], { zip64: true });
  const items = await listZip(blob);
  assert.deepEqual(items.map(({ name, size, method }) => ({ name, size, method })), [
    { name: "2024-02-01.md", size: 14, method: 8 },
    { name: "2024-02-02.md", size: 14, method: 0 }
  ]);
  const reading = await read("big.zip", blob);
  assert.deepEqual(reading.days, [{ date: "2024-02-01", content: "Zip64 day one." }, { date: "2024-02-02", content: "Zip64 day two." }]);
});

const noise = (length: number, seed = 1) => new Uint8Array(length).map((_, index) => (Math.imul(index + seed, 2654435761) >>> 24) & 0xff);
const dayName = (index: number) => `${new Date(Date.UTC(2020, 0, 1 + index)).toISOString().slice(0, 10)}.md`;

function watched(blob: Blob): { blob: Blob; reads: number[] } {
  const reads: number[] = [];
  const slice = (start = 0, end = blob.size) => {
    const part = blob.slice(start, end);
    reads.push(part.size);
    return part;
  };
  return { blob: { size: blob.size, slice } as unknown as Blob, reads };
}

test("small neighbours are read from the file together, in bounded reads that leave out the photos between them", async () => {
  const photo = noise(300_000);
  const small = watched(zipBlob(Array.from({ length: 400 }, (_, index) => ({ name: dayName(index), data: `Day ${index}.\n${"word ".repeat(300)}` }))));
  const reading = await read("export.zip", small.blob);
  assert.equal(reading.days.length, 400);
  assert.ok(small.reads.length < 10, `400 small entries took ${small.reads.length} reads`);

  const mixed = watched(zipBlob(Array.from({ length: 12 }, (_, index) => index % 2
    ? { name: `photo-${index}.jpg`, data: photo, method: 0 }
    : { name: dayName(index), data: noise(100_000, index).map((byte) => 97 + byte % 26), method: 0 })));
  const withPhotos = await read("export.zip", mixed.blob);
  assert.equal(withPhotos.days.length, 6);
  assert.equal(withPhotos.otherFiles, 6);
  const entries = mixed.reads.slice(3);
  assert.ok(Math.max(...mixed.reads) <= 256 * 1024, `one read held ${Math.max(...mixed.reads)} bytes`);
  assert.ok(entries.reduce((sum, size) => sum + size, 0) < 700_000, "the photos were read");
});

test("an entry too large for a shared read, or pushed out of it by a long extra field, is still read whole", async () => {
  const large = noise(700_000);
  const blob = zipBlob([{ name: "2024-01-01.json", data: large }, { name: "2024-01-02.json", data: large, method: 0 }, { name: "2024-01-03.md", data: "After." }]);
  const items = await listZip(blob);
  const readItem = zipReader(blob, items);
  assert.deepEqual(await Promise.all(items.toReversed().map((item) => readItem(item, () => {}))), [new TextEncoder().encode("After."), large, large]);
  assert.deepEqual(await readItem(items[0], () => {}), large);
  assert.deepEqual(await readItem(items[1], () => {}), large);
  assert.equal(Buffer.from(await readItem(items[2], () => {})).toString(), "After.");

  const bytes = new Uint8Array(await zipBlob([{ name: "2024-01-01.md", data: "-".repeat(5000) + "Moved.", method: 0 }]).arrayBuffer());
  new DataView(bytes.buffer).setUint16(28, 5000, true);
  const padded = new Blob([bytes]);
  const item = { ...(await listZip(padded))[0], size: 6, compressedSize: 6 };
  assert.equal(Buffer.from(await readZipItem(padded, item, () => {})).toString(), "Moved.");
});

test("entries that overlap, repeat, run backwards or are damaged give what each gives alone", async () => {
  const blob = zipBlob([
    { name: "a.md", data: "First." },
    { name: "b.md", data: "x", raw: new Uint8Array([0xff, 0xff, 0xff, 0xff]) },
    { name: "c.md", data: "Stored.", method: 0 },
    { name: "d.md", data: "Last." }
  ]);
  const [a, b, c, d] = await listZip(blob);
  const list: [ZipItem, string][] = [
    [d, "Last."], [c, "Stored."], [a, "First."], [{ ...a }, "First."], [b, "Damaged"],
    [{ ...c, offset: c.offset + 1 }, "Damaged"],
    [{ ...c, size: 3, compressedSize: 3 }, "Sto"],
    [{ ...d, compressedSize: d.compressedSize - 2 }, "Damaged"],
    [{ ...d, compressedSize: blob.size }, "Damaged"],
    [{ ...d, offset: blob.size - 10 }, "Damaged"],
    [{ ...d, offset: 2 ** 40 }, "Damaged"],
    [a, "First."]
  ];
  const readItem = zipReader(blob, list.map(([item]) => item));
  for (const [item, expected] of list) {
    for (const reader of [readItem, (item: ZipItem, take: (count: number) => void) => readZipItem(blob, item, take)]) {
      assert.equal(await reader(item, () => {}).then((data) => Buffer.from(data).toString(), (cause: Error) => cause instanceof EntryError ? cause.message : String(cause)), expected);
    }
  }
});

test("a file that can no longer be read fails the whole pick, not one entry", async () => {
  const blob = zipBlob(Array.from({ length: 8 }, (_, index) => ({ name: dayName(index), data: noise(100_000, index), method: 0 })));
  const gone = new DOMException("gone", "NotReadableError");
  let reads = 0;
  const removed = { size: blob.size, slice: (start: number, end: number) => ++reads > 4 ? { arrayBuffer: () => Promise.reject(gone), stream: () => new ReadableStream({ start: (controller) => controller.error(gone) }) } : blob.slice(start, end) } as unknown as Blob;
  await assert.rejects(read("export.zip", removed), gone);
});
