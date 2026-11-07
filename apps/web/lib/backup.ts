import type { RestoreCounts } from "./types";

export function backupPreview(value: unknown): RestoreCounts {
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error("Backup file must include all four data arrays.");
  const backup = value as Record<string, unknown>;
  if (!["dailyEntries", "thoughtTypes", "thoughts", "wishlistItems"].every((key) => Array.isArray(backup[key]))) {
    throw new Error("Backup file must include all four data arrays.");
  }
  return {
    dailyEntries: (backup.dailyEntries as unknown[]).length,
    thoughtTypes: (backup.thoughtTypes as unknown[]).length,
    thoughts: (backup.thoughts as unknown[]).length,
    wishlistItems: (backup.wishlistItems as unknown[]).length,
    moods: Array.isArray(backup.moods) ? backup.moods.length : 0
  };
}
