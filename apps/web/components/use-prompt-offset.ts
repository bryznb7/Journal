"use client";

import { useState } from "react";
import { readPromptOffset, writePromptOffset } from "../lib/prompt-shuffle";
import { useClientValue } from "./use-client-value";

// Today's "Different prompt" offset, shared by Home and the journal through localStorage (lib/prompt-shuffle.ts).
// The server renders offset 0; the browser reads the stored offset, and a choice made here wins until the day changes.
export function usePromptOffset(userId: string, today: string | null): [number, () => void] {
  const stored = useClientValue(() => {
    try { return today ? readPromptOffset(localStorage, userId, today) : 0; } catch { return 0; }
  }, 0);
  const key = `${userId}:${today}`;
  const [chosen, setChosen] = useState<{ key: string; offset: number } | null>(null);
  const offset = chosen?.key === key ? chosen.offset : stored;
  const next = () => {
    if (!today) return;
    setChosen({ key, offset: offset + 1 });
    try { writePromptOffset(localStorage, userId, today, offset + 1); } catch {}
  };
  return [offset, next];
}
