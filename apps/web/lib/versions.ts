import type { ApiClient } from "./api";
import type { JournalVersionPreview, JournalVersionText } from "./types";

export function loadVersionPreviews(api: ApiClient, date: string, signal?: AbortSignal): Promise<JournalVersionPreview[]> {
  return api<JournalVersionPreview[]>(`/api/journal/versions/${date}/previews`, { signal });
}

export function loadVersion(api: ApiClient, date: string, id: number, signal?: AbortSignal): Promise<JournalVersionText> {
  return api<JournalVersionText>(`/api/journal/versions/${date}/${id}`, { signal });
}

export async function loadLatestVersionText(api: ApiClient, date: string): Promise<string | false> {
  const [latest] = await loadVersionPreviews(api, date);
  return latest ? (await loadVersion(api, date, latest.id)).content : false;
}

export function deleteVersionHistory(api: ApiClient, date: string): Promise<null> {
  return api<null>(`/api/journal/versions/${date}`, { method: "DELETE" });
}

export function chosenVersion(versions: JournalVersionPreview[], id: number | null): JournalVersionPreview | null {
  return versions.find((version) => version.id === id) ?? versions[0] ?? null;
}
