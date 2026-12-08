import type { ApiClient } from "./api";
import type { BackupDocument, RestoreCounts } from "./types";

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
    wishlistItems: (backup.wishlistItems as unknown[]).length
  };
}

export async function loadMarkdownDocument(api: ApiClient, signal?: AbortSignal): Promise<{ doc: BackupDocument } | { error: string }> {
  try {
    return { doc: await api<BackupDocument>("/api/backup?markdown=1", signal ? { signal } : undefined) };
  } catch (cause) {
    return { error: (cause as Error | null)?.message || "Unable to load entries." };
  }
}
