export const MAX_ZIP_ENTRIES = 50_000;
const MAX_DIRECTORY_BYTES = 64 * 1024 * 1024;
const FIRST_BUFFER_BYTES = 64 * 1024;
const SHARED_READ_BYTES = 256 * 1024;
const SHARED_GAP_BYTES = 64 * 1024;
const ITEM_HEADER_ROOM = 1024;
const INFLATE_STEP_BYTES = 64 * 1024;
const END = 0x06054b50;
const ZIP64_LOCATOR = 0x07064b50;
const ZIP64_END = 0x06064b50;
const CENTRAL = 0x02014b50;
const LOCAL = 0x04034b50;
const SATURATED = 0xffffffff;

export const zipMessages = {
  unreadable: "This file is not a zip archive Nowment can read.",
  tooManyFiles: "This zip holds more than 50,000 files."
};

export const zipReasons = {
  unsafe: "Unsafe file name",
  nested: "Archives inside archives are not read",
  method: "Compressed in a way Nowment cannot read",
  encrypted: "Encrypted",
  damaged: "Damaged"
};

export class PickError extends Error {}

export class EntryError extends Error {}

export type ZipItem = { name: string; method: number; encrypted: boolean; compressedSize: number; size: number; offset: number };

async function view(blob: Blob, start: number, end: number): Promise<DataView> {
  return new DataView(await blob.slice(start, end).arrayBuffer());
}

function uint64(data: DataView, at: number): number {
  const value = data.getUint32(at, true) + data.getUint32(at + 4, true) * 2 ** 32;
  if (!Number.isSafeInteger(value)) throw new PickError(zipMessages.unreadable);
  return value;
}

async function directoryRange(blob: Blob): Promise<{ count: number; size: number; offset: number }> {
  const tailStart = Math.max(0, blob.size - 65_557);
  const tail = await view(blob, tailStart, blob.size);
  let at = -1;
  for (let index = tail.byteLength - 22; index >= 0; index--) {
    if (tail.getUint32(index, true) === END && index + 22 + tail.getUint16(index + 20, true) <= tail.byteLength) { at = index; break; }
  }
  if (at < 0) throw new PickError(zipMessages.unreadable);
  const count = tail.getUint16(at + 10, true);
  const size = tail.getUint32(at + 12, true);
  const offset = tail.getUint32(at + 16, true);
  const end = tailStart + at;
  const locator = end >= 20 ? await view(blob, end - 20, end) : null;
  if (locator && locator.getUint32(0, true) === ZIP64_LOCATOR) {
    const record = uint64(locator, 8);
    const zip64 = await view(blob, record, record + 56);
    if (zip64.byteLength < 56 || zip64.getUint32(0, true) !== ZIP64_END) throw new PickError(zipMessages.unreadable);
    return { count: uint64(zip64, 32), size: uint64(zip64, 40), offset: uint64(zip64, 48) };
  }
  if (size === SATURATED || offset === SATURATED) throw new PickError(zipMessages.unreadable);
  return { count, size, offset };
}

export async function listZip(blob: Blob): Promise<ZipItem[]> {
  const range = await directoryRange(blob);
  if (range.count > MAX_ZIP_ENTRIES) throw new PickError(zipMessages.tooManyFiles);
  if (range.size > MAX_DIRECTORY_BYTES || range.offset + range.size > blob.size) throw new PickError(zipMessages.unreadable);
  const directory = await view(blob, range.offset, range.offset + range.size);
  const decoder = new TextDecoder();
  const items: ZipItem[] = [];
  let position = 0;
  for (let index = 0; index < range.count; index++) {
    if (position + 46 > directory.byteLength || directory.getUint32(position, true) !== CENTRAL) throw new PickError(zipMessages.unreadable);
    const flags = directory.getUint16(position + 8, true);
    const method = directory.getUint16(position + 10, true);
    let compressedSize = directory.getUint32(position + 20, true);
    let size = directory.getUint32(position + 24, true);
    const nameLength = directory.getUint16(position + 28, true);
    const extraLength = directory.getUint16(position + 30, true);
    const commentLength = directory.getUint16(position + 32, true);
    let offset = directory.getUint32(position + 42, true);
    const extraStart = position + 46 + nameLength;
    const next = extraStart + extraLength + commentLength;
    if (next > directory.byteLength) throw new PickError(zipMessages.unreadable);
    const name = decoder.decode(new Uint8Array(directory.buffer, directory.byteOffset + position + 46, nameLength));
    for (let field = extraStart; field + 4 <= extraStart + extraLength;) {
      const id = directory.getUint16(field, true);
      const length = directory.getUint16(field + 2, true);
      if (id === 1) {
        const wanted = [size, compressedSize, offset].filter((value) => value === SATURATED).length;
        if (wanted * 8 > length || field + 4 + wanted * 8 > directory.byteLength) throw new PickError(zipMessages.unreadable);
        const values = Array.from({ length: wanted }, (_, slot) => uint64(directory, field + 4 + slot * 8));
        if (size === SATURATED) size = values.shift() ?? size;
        if (compressedSize === SATURATED) compressedSize = values.shift() ?? compressedSize;
        if (offset === SATURATED) offset = values.shift() ?? offset;
      }
      field += 4 + length;
    }
    items.push({ name, method, encrypted: (flags & 1) === 1, compressedSize, size, offset });
    position = next;
  }
  return items;
}

async function collect(stream: ReadableStream<Uint8Array>, size: number, take: (count: number) => void): Promise<Uint8Array> {
  const reader = stream.getReader();
  let out = new Uint8Array(Math.min(size, FIRST_BUFFER_BYTES));
  let at = 0;
  try {
    for (;;) {
      let chunk: ReadableStreamReadResult<Uint8Array>;
      try { chunk = await reader.read(); } catch { throw new EntryError(zipReasons.damaged); }
      if (chunk.done) break;
      if (at + chunk.value.length > size) throw new EntryError(zipReasons.damaged);
      take(chunk.value.length);
      if (at + chunk.value.length > out.length) {
        const grown = new Uint8Array(Math.min(size, Math.max(out.length * 2, at + chunk.value.length)));
        grown.set(out.subarray(0, at));
        out = grown;
      }
      out.set(chunk.value, at);
      at += chunk.value.length;
    }
  } catch (cause) {
    void reader.cancel().catch(() => {});
    throw cause;
  }
  if (at !== size) throw new EntryError(zipReasons.damaged);
  return out;
}

function inflate(data: Uint8Array<ArrayBuffer>, size: number, take: (count: number) => void): Promise<Uint8Array> {
  const { writable, readable } = new DecompressionStream("deflate-raw");
  const writer = writable.getWriter();
  const feed = async () => {
    for (let at = 0; at < data.length; at += INFLATE_STEP_BYTES) await writer.write(data.subarray(at, at + INFLATE_STEP_BYTES));
    await writer.close();
  };
  feed().catch(() => {});
  return collect(readable, size, take);
}

type Span = { from: number; to: number };

function shareReads(items: ZipItem[]): Map<ZipItem, Span> {
  const spans = new Map<ZipItem, Span>();
  let span: Span | null = null;
  for (const item of items) {
    const end = item.offset + ITEM_HEADER_ROOM + item.compressedSize;
    if (span && item.offset >= span.from && item.offset - span.to <= SHARED_GAP_BYTES && Math.max(span.to, end) - span.from <= SHARED_READ_BYTES) span.to = Math.max(span.to, end);
    else span = { from: item.offset, to: end };
    spans.set(item, span);
  }
  return spans;
}

type ReadZipItem = (item: ZipItem, take: (count: number) => void) => Promise<Uint8Array>;

export function zipReader(blob: Blob, items: ZipItem[]): ReadZipItem {
  const spans = shareReads(items);
  let held: { span: Span; bytes: Uint8Array<ArrayBuffer> } | null = null;
  return async (item, take) => {
    const span = spans.get(item);
    const shared = span !== undefined && span.to - span.from <= SHARED_READ_BYTES;
    let near = shared && held?.span === span ? held : null;
    if (shared && !near) {
      held = null;
      near = { span, bytes: new Uint8Array(await blob.slice(span.from, span.to).arrayBuffer()) };
      held = near;
    }
    const header = near ? new DataView(near.bytes.buffer, Math.min(item.offset - near.span.from, near.bytes.length)) : await view(blob, item.offset, item.offset + 30);
    if (header.byteLength < 30 || header.getUint32(0, true) !== LOCAL) throw new EntryError(zipReasons.damaged);
    const start = item.offset + 30 + header.getUint16(26, true) + header.getUint16(28, true);
    const end = start + item.compressedSize;
    if (end > blob.size) throw new EntryError(zipReasons.damaged);
    if (item.method === 0 && item.compressedSize !== item.size) throw new EntryError(zipReasons.damaged);
    if (near && end <= near.span.from + near.bytes.length) {
      const data = near.bytes.subarray(start - near.span.from, end - near.span.from);
      if (item.method !== 0) return inflate(data, item.size, take);
      take(data.length);
      return data.slice();
    }
    const data = blob.slice(start, end).stream();
    return collect(item.method === 0 ? data : data.pipeThrough(new DecompressionStream("deflate-raw")), item.size, take);
  };
}
