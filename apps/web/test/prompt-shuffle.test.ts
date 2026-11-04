import assert from "node:assert/strict";
import test from "node:test";
import { readPromptOffset, writePromptOffset } from "../lib/prompt-shuffle";

const today = "2026-11-04";
const reading = (value: string | null) => ({ getItem: () => value });

test("readPromptOffset ignores anything but today's valid offset", () => {
  for (const value of [null, '{"date":"2026-11-03","offset":3}', "nope", `{"date":"${today}","offset":-1}`, `{"date":"${today}","offset":1.5}`]) {
    assert.equal(readPromptOffset(reading(value), 7, today), 0);
  }
  assert.equal(readPromptOffset({ getItem: () => { throw new Error("x"); } }, 7, today), 0);
  assert.equal(readPromptOffset(null, 7, today), 0);
  assert.equal(readPromptOffset(reading(`{"date":"${today}","offset":3}`), 7, today), 3);
});

test("writePromptOffset stores date and offset and never throws", () => {
  const saved: string[] = [];
  writePromptOffset({ setItem: (k, v) => saved.push(k, v) }, 7, today, 4);
  assert.deepEqual(saved, ["daybook:7:prompt-shuffle", '{"date":"2026-11-04","offset":4}']);
  writePromptOffset({ setItem: () => { throw new Error("x"); } }, 7, today, 4);
});
