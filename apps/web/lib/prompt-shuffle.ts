const keyFor = (userId: string | number) => `daybook:${userId}:prompt-shuffle`;

export function readPromptOffset(storage: Pick<Storage, "getItem"> | null, userId: string | number, today: string): number {
  try {
    const raw = storage?.getItem(keyFor(userId));
    if (!raw) return 0;
    const value = JSON.parse(raw);
    return value?.date === today && Number.isInteger(value.offset) && value.offset >= 0 ? value.offset : 0;
  } catch { return 0; }
}

export function writePromptOffset(storage: Pick<Storage, "setItem"> | null, userId: string | number, today: string, offset: number): void {
  try { storage?.setItem(keyFor(userId), JSON.stringify({ date: today, offset })); } catch {}
}
