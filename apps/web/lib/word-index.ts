export type Vocabulary = { text: string; starts: Uint32Array };

export type WordIndexBuilder = { add(...fields: (string | null)[]): Uint32Array; finish(): Vocabulary };

export const WORDS = /[\p{L}\p{M}\p{N}]+/gu;

const WORD_CHARACTER = /[\p{L}\p{M}\p{N}]/u;
const IN_WORD = 1;
const BETWEEN_WORDS = 2;
const SEPARATOR = 10;
const FNV_OFFSET = 0x811c9dc5;
const FNV_PRIME = 0x01000193;

const isHighSurrogate = (unit: number) => unit >= 0xd800 && unit < 0xdc00;

function grown<T extends Uint16Array | Uint32Array | Int32Array>(array: T, length: number): T {
  if (length <= array.length) return array;
  const larger = new (array.constructor as new (length: number) => T)(Math.max(length, array.length * 2));
  larger.set(array);
  return larger;
}

export function wordIndexBuilder(): WordIndexBuilder {
  const kinds = new Uint8Array(0x10000);
  let units = new Uint16Array(1 << 14);
  let starts = new Uint32Array(1 << 11);
  let hashes = new Int32Array(1 << 11);
  let slots = new Uint32Array(1 << 12);
  let ids = new Uint32Array(1 << 11);
  let words = 0;
  let end = 1;
  let found = 0;
  units[0] = SEPARATOR;

  const wordUnits = (text: string, at: number): number => {
    const unit = text.charCodeAt(at);
    if (isHighSurrogate(unit)) {
      const point = text.codePointAt(at)!;
      return point > 0xffff && WORD_CHARACTER.test(String.fromCodePoint(point)) ? 2 : 0;
    }
    kinds[unit] = WORD_CHARACTER.test(String.fromCharCode(unit)) ? IN_WORD : BETWEEN_WORDS;
    return kinds[unit] === IN_WORD ? 1 : 0;
  };

  const slotFor = (hash: number) => (hash ^ (hash >>> 15)) & (slots.length - 1);

  const widenSlots = () => {
    slots = new Uint32Array(slots.length * 4);
    for (let id = 0; id < words; id++) {
      let slot = slotFor(hashes[id]);
      while (slots[slot]) slot = (slot + 1) & (slots.length - 1);
      slots[slot] = id + 1;
    }
  };

  const idOf = (text: string, from: number, size: number, hash: number): number => {
    let slot = slotFor(hash);
    for (; slots[slot]; slot = (slot + 1) & (slots.length - 1)) {
      const id = slots[slot] - 1;
      const start = starts[id];
      if (hashes[id] !== hash || units[start + size] !== SEPARATOR) continue;
      let same = 0;
      while (same < size && units[start + same] === text.charCodeAt(from + same)) same++;
      if (same === size) return id;
    }
    units = grown(units, end + size + 1);
    starts = grown(starts, words + 1);
    hashes = grown(hashes, words + 1);
    starts[words] = end;
    hashes[words] = hash;
    for (let index = 0; index < size; index++) units[end++] = text.charCodeAt(from + index);
    units[end++] = SEPARATOR;
    slots[slot] = ++words;
    if (words * 2 > slots.length) widenSlots();
    return words - 1;
  };

  const addText = (text: string) => {
    const length = text.length;
    let from = 0;
    let hash = FNV_OFFSET;
    for (let at = 0; at <= length;) {
      const unit = at < length ? text.charCodeAt(at) : SEPARATOR;
      if (kinds[unit] === IN_WORD) {
        hash = Math.imul(hash ^ unit, FNV_PRIME);
        at++;
        continue;
      }
      const wide = at < length && kinds[unit] !== BETWEEN_WORDS ? wordUnits(text, at) : 0;
      if (wide === 1) continue;
      if (wide === 2) {
        hash = Math.imul(Math.imul(hash ^ unit, FNV_PRIME) ^ text.charCodeAt(at + 1), FNV_PRIME);
        at += 2;
        continue;
      }
      if (at > from) {
        ids = grown(ids, found + 1);
        ids[found++] = idOf(text, from, at - from, hash);
        hash = FNV_OFFSET;
      }
      from = ++at;
    }
  };

  return {
    add(...fields) {
      found = 0;
      for (const field of fields) if (field) addText(field.toLowerCase());
      return ids.slice(0, found);
    },
    finish: () => ({ text: new TextDecoder("utf-16le").decode(units.subarray(0, end)), starts: starts.slice(0, words) })
  };
}

export type WordMarks = { starting: Uint32Array; holding: Uint32Array; all: number; tokens: string[]; exact: boolean };

const MARKS = 31;
const SPLIT_CHARACTER_AT_AN_END = /^[\udc00-\udfff]|[\ud800-\udbff]$/;

export function markWords({ text, starts }: Vocabulary, needle: string): WordMarks {
  const tokens = needle.match(WORDS) ?? [];
  const starting = new Uint32Array(starts.length);
  const holding = new Uint32Array(starts.length);
  const loose = SPLIT_CHARACTER_AT_AN_END.test(needle);
  let all = 0;
  tokens.forEach((token, index) => {
    const mark = 1 << (index % MARKS);
    const mayBeginInside = loose || (index === 0 && needle.startsWith(token));
    const mayEndInside = loose || (index === tokens.length - 1 && needle.endsWith(token));
    all |= mark;
    let id = 0;
    for (let at = text.indexOf(token); at >= 0;) {
      while (id + 1 < starts.length && starts[id + 1] <= at) id++;
      const next = id + 1 < starts.length ? starts[id + 1] : text.length;
      if (starts[id] === at) starting[id] |= mark;
      if ((mayBeginInside || starts[id] === at) && (mayEndInside || text.startsWith(token, next - 1 - token.length))) holding[id] |= mark;
      at = next < text.length ? text.indexOf(token, next) : -1;
    }
  });
  return { starting, holding, all, tokens, exact: tokens.length <= MARKS };
}
