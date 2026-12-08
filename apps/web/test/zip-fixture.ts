import { deflateRawSync } from "node:zlib";

export type ZipInput = { name: string; data: Uint8Array | string; method?: number; flags?: number; size?: number; raw?: Uint8Array };

const encoder = new TextEncoder();

function setUint64(view: DataView, at: number, value: number) {
  view.setUint32(at, value % 2 ** 32, true);
  view.setUint32(at + 4, Math.floor(value / 2 ** 32), true);
}

function concat(parts: Uint8Array[]): Uint8Array {
  const out = new Uint8Array(parts.reduce((sum, part) => sum + part.length, 0));
  let at = 0;
  for (const part of parts) { out.set(part, at); at += part.length; }
  return out;
}

export function zipBytes(inputs: ZipInput[], options: { zip64?: boolean; count?: number } = {}): Uint8Array {
  const zip64 = options.zip64 ?? false;
  const locals: Uint8Array[] = [];
  const centrals: Uint8Array[] = [];
  let offset = 0;
  for (const input of inputs) {
    const data = typeof input.data === "string" ? encoder.encode(input.data) : input.data;
    const method = input.method ?? 8;
    const body = input.raw ?? (method === 8 ? new Uint8Array(deflateRawSync(data)) : data);
    const name = encoder.encode(input.name);
    const size = input.size ?? data.length;
    const flags = (input.flags ?? 0) | 0x800;
    const local = new DataView(new ArrayBuffer(30));
    local.setUint32(0, 0x04034b50, true);
    local.setUint16(4, 45, true);
    local.setUint16(6, flags, true);
    local.setUint16(8, method, true);
    local.setUint32(18, zip64 ? 0xffffffff : body.length, true);
    local.setUint32(22, zip64 ? 0xffffffff : size, true);
    local.setUint16(26, name.length, true);
    locals.push(new Uint8Array(local.buffer), name, body);
    const extra = new DataView(new ArrayBuffer(zip64 ? 28 : 0));
    if (zip64) {
      extra.setUint16(0, 1, true);
      extra.setUint16(2, 24, true);
      setUint64(extra, 4, size);
      setUint64(extra, 12, body.length);
      setUint64(extra, 20, offset);
    }
    const central = new DataView(new ArrayBuffer(46));
    central.setUint32(0, 0x02014b50, true);
    central.setUint16(4, 45, true);
    central.setUint16(6, 45, true);
    central.setUint16(8, flags, true);
    central.setUint16(10, method, true);
    central.setUint32(20, zip64 ? 0xffffffff : body.length, true);
    central.setUint32(24, zip64 ? 0xffffffff : size, true);
    central.setUint16(28, name.length, true);
    central.setUint16(30, extra.byteLength, true);
    central.setUint32(42, zip64 ? 0xffffffff : offset, true);
    centrals.push(new Uint8Array(central.buffer), name, new Uint8Array(extra.buffer));
    offset += 30 + name.length + body.length;
  }
  const directory = concat(centrals);
  const count = options.count ?? inputs.length;
  const tail: Uint8Array[] = [];
  if (zip64) {
    const record = new DataView(new ArrayBuffer(56));
    record.setUint32(0, 0x06064b50, true);
    setUint64(record, 4, 44);
    record.setUint16(12, 45, true);
    record.setUint16(14, 45, true);
    setUint64(record, 24, count);
    setUint64(record, 32, count);
    setUint64(record, 40, directory.length);
    setUint64(record, 48, offset);
    const locator = new DataView(new ArrayBuffer(20));
    locator.setUint32(0, 0x07064b50, true);
    setUint64(locator, 8, offset + directory.length);
    locator.setUint32(16, 1, true);
    tail.push(new Uint8Array(record.buffer), new Uint8Array(locator.buffer));
  }
  const end = new DataView(new ArrayBuffer(22));
  end.setUint32(0, 0x06054b50, true);
  end.setUint16(8, zip64 ? 0xffff : count, true);
  end.setUint16(10, zip64 ? 0xffff : count, true);
  end.setUint32(12, zip64 ? 0xffffffff : directory.length, true);
  end.setUint32(16, zip64 ? 0xffffffff : offset, true);
  tail.push(new Uint8Array(end.buffer));
  return concat([...locals, directory, ...tail]);
}

export function zipBlob(inputs: ZipInput[], options: { zip64?: boolean; count?: number } = {}): Blob {
  return new Blob([zipBytes(inputs, options) as Uint8Array<ArrayBuffer>]);
}
