import { API_CONTRACT, browserTimeZone, type ApiClient } from "./api";
import type { Vault } from "./vault";
import { uniqueNames, zip, type ZipFile } from "./zip-writer";

export const MAX_MEDIA_BYTES = 25 * 1024 * 1024;
export const MAX_AUDIO_SECONDS = 600;
export const PHOTO_SIDE = 2048;
export const THUMB_SIDE = 320;
export const PHOTO_QUALITY = 0.85;
export const SEAL_OVERHEAD = 28;

export const mediaMessages = {
  undecodable: "This browser can't open that picture. Try a JPEG or PNG, or add it from the phone that took it.",
  notAudio: "That file isn't an audio file Nowment can add.",
  tooLarge: "That file is too large. Photos and audio can be up to 25 MiB each.",
  noRecorder: "This browser can't record audio. Add an audio file instead.",
  noMicrophone: "Nowment couldn't use the microphone. Allow it in the browser's site settings, then try again."
};

export class MediaError extends Error {}

export type MediaKind = "photo" | "audio";

export type MediaItem = {
  id: string;
  kind: MediaKind;
  date: string | null;
  thoughtId: number | null;
  bytes: number;
  thumbBytes: number;
  meta: string;
  createdAt: string;
};

export type MediaList = { items: MediaItem[]; used: number; cap: number };

export type MediaMeta = { type: string; width?: number; height?: number; duration?: number; name?: string; caption?: string };

export type MediaOwner = { date: string } | { thoughtId: number };

export type Prepared = { kind: MediaKind; file: Blob; thumb?: Blob; meta: MediaMeta };

export function newMediaId(random: (bytes: Uint8Array) => Uint8Array = (bytes) => crypto.getRandomValues(bytes)): string {
  return Array.from(random(new Uint8Array(16)), (byte) => byte.toString(16).padStart(2, "0")).join("");
}

export function ownerQuery(owner: MediaOwner): string {
  return "date" in owner ? `date=${owner.date}` : `thoughtId=${owner.thoughtId}`;
}

export function fitWithin(width: number, height: number, side: number): { width: number; height: number } {
  const scale = Math.min(1, side / Math.max(width, height));
  return { width: Math.max(1, Math.round(width * scale)), height: Math.max(1, Math.round(height * scale)) };
}

const extensions: Record<string, string> = {
  "image/jpeg": "jpg",
  "audio/webm": "webm",
  "audio/ogg": "ogg",
  "audio/mp4": "m4a",
  "audio/x-m4a": "m4a",
  "audio/aac": "aac",
  "audio/mpeg": "mp3",
  "audio/wav": "wav",
  "audio/x-wav": "wav",
  "audio/flac": "flac"
};

export function extensionFor(type: string): string {
  return extensions[type.split(";")[0].trim().toLowerCase()] ?? "bin";
}

export function formatDuration(seconds: number): string {
  const whole = Math.max(0, Math.round(seconds));
  return `${Math.floor(whole / 60)}:${String(whole % 60).padStart(2, "0")}`;
}

export function formatBytes(bytes: number): string {
  if (bytes >= 1024 ** 3) return `${(bytes / 1024 ** 3).toFixed(1)} GiB`;
  if (bytes >= 1024 ** 2) return `${(bytes / 1024 ** 2).toFixed(1)} MiB`;
  return `${Math.max(1, Math.round(bytes / 1024))} KiB`;
}

async function drawJpeg(bitmap: ImageBitmap, side: number): Promise<{ blob: Blob; width: number; height: number }> {
  const size = fitWithin(bitmap.width, bitmap.height, side);
  const canvas = document.createElement("canvas");
  canvas.width = size.width;
  canvas.height = size.height;
  const context = canvas.getContext("2d");
  if (!context) throw new MediaError(mediaMessages.undecodable);
  context.drawImage(bitmap, 0, 0, size.width, size.height);
  const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, "image/jpeg", PHOTO_QUALITY));
  if (!blob) throw new MediaError(mediaMessages.undecodable);
  return { blob, ...size };
}

export async function preparePhoto(file: Blob, caption = ""): Promise<Prepared> {
  let bitmap: ImageBitmap;
  try {
    bitmap = await createImageBitmap(file, { imageOrientation: "from-image" });
  } catch {
    throw new MediaError(mediaMessages.undecodable);
  }
  try {
    const photo = await drawJpeg(bitmap, PHOTO_SIDE);
    const thumb = await drawJpeg(bitmap, THUMB_SIDE);
    if (photo.blob.size + SEAL_OVERHEAD > MAX_MEDIA_BYTES) throw new MediaError(mediaMessages.tooLarge);
    const meta: MediaMeta = { type: "image/jpeg", width: photo.width, height: photo.height };
    if (caption.trim()) meta.caption = caption.trim().slice(0, 300);
    return { kind: "photo", file: photo.blob, thumb: thumb.blob, meta };
  } finally {
    bitmap.close();
  }
}

const containers: Record<string, string> = { "video/webm": "audio/webm", "video/mp4": "audio/mp4", "video/ogg": "audio/ogg" };

export function prepareAudio(file: Blob, name: string, duration?: number): Prepared {
  const given = file.type.split(";")[0].trim().toLowerCase();
  const type = containers[given] ?? given;
  if (!type.startsWith("audio/")) throw new MediaError(mediaMessages.notAudio);
  if (file.size + SEAL_OVERHEAD > MAX_MEDIA_BYTES) throw new MediaError(mediaMessages.tooLarge);
  const meta: MediaMeta = { type: given === type ? file.type : type };
  if (name) meta.name = name.slice(0, 200);
  if (duration !== undefined && Number.isFinite(duration)) meta.duration = Math.round(duration * 10) / 10;
  return { kind: "audio", file, meta };
}

export function recorderType(supported: (type: string) => boolean): string | null {
  return ["audio/webm;codecs=opus", "audio/webm", "audio/mp4"].find((type) => supported(type)) ?? null;
}

const bytesOf = async (blob: Blob) => new Uint8Array(await blob.arrayBuffer());

export type SealedMedia = { kind: Prepared["kind"]; meta: string; thumb?: Uint8Array; file: Uint8Array };

export async function sealMedia(vault: Vault, id: string, { kind, meta, thumb, file }: Prepared): Promise<SealedMedia> {
  return {
    kind,
    meta: await vault.seal("media-meta", JSON.stringify(meta), id),
    ...(thumb ? { thumb: await vault.sealFile("media-thumb", await bytesOf(thumb), id) } : {}),
    file: await vault.sealFile("media", await bytesOf(file), id)
  };
}

export async function openSealedMedia(vault: Vault, id: string, { kind, meta: sealedMeta, thumb, file }: SealedMedia): Promise<Prepared> {
  const meta = JSON.parse(await vault.open("media-meta", sealedMeta, id)) as MediaMeta;
  return {
    kind,
    meta,
    ...(thumb ? { thumb: new Blob([await vault.openFile("media-thumb", thumb, id) as BlobPart], { type: "image/jpeg" }) } : {}),
    file: new Blob([await vault.openFile("media", file, id) as BlobPart], { type: meta.type })
  };
}

export async function sealPrepared(vault: Vault, id: string, prepared: Prepared): Promise<FormData> {
  const sealed = await sealMedia(vault, id, prepared);
  const form = new FormData();
  form.append("meta", sealed.meta);
  if (sealed.thumb) form.append("thumb", new Blob([sealed.thumb as BlobPart]), "thumb");
  form.append("file", new Blob([sealed.file as BlobPart]), "file");
  return form;
}

export async function uploadMedia(api: ApiClient, vault: Vault, owner: MediaOwner, prepared: Prepared, id = newMediaId(), signal?: AbortSignal): Promise<MediaItem> {
  const body = await sealPrepared(vault, id, prepared);
  return api<MediaItem>(`/api/media?id=${id}&kind=${prepared.kind}&${ownerQuery(owner)}`, { method: "POST", body, signal });
}

export function listMedia(api: ApiClient, query: MediaOwner | { from: string; to: string } | null, signal?: AbortSignal): Promise<MediaList> {
  const search = query === null ? "" : "from" in query ? `?from=${query.from}&to=${query.to}` : `?${ownerQuery(query)}`;
  return api<MediaList>(`/api/media${search}`, { signal });
}

export function deleteMedia(api: ApiClient, id: string): Promise<null> {
  return api<null>(`/api/media/${id}`, { method: "DELETE" });
}

export async function openMeta(vault: Vault, item: MediaItem): Promise<MediaMeta> {
  const parsed = JSON.parse(await vault.open("media-meta", item.meta, item.id)) as MediaMeta;
  if (typeof parsed?.type !== "string") throw new MediaError("This attachment can't be opened.");
  return parsed;
}

export type FetchBytes = (path: string, signal?: AbortSignal) => Promise<Uint8Array>;

export const fetchBytes: FetchBytes = async (path, signal) => {
  const headers = new Headers({ "X-Nowment-Contract": String(API_CONTRACT) });
  const zone = browserTimeZone();
  if (zone) headers.set("X-Nowment-Time-Zone", zone);
  const response = await fetch(path, { headers, signal, credentials: "same-origin" });
  if (!response.ok) throw Object.assign(new MediaError(response.status === 404 ? "This attachment was deleted." : "Nowment couldn't load this attachment."), { status: response.status });
  return new Uint8Array(await response.arrayBuffer());
};

export async function openMedia(vault: Vault, item: MediaItem, meta: MediaMeta, thumb = false, fetcher: FetchBytes = fetchBytes, signal?: AbortSignal): Promise<Blob> {
  const sealed = await fetcher(`/api/media/${item.id}${thumb ? "/thumb" : ""}`, signal);
  const plain = await vault.openFile(thumb ? "media-thumb" : "media", sealed, item.id);
  return new Blob([plain as BlobPart], { type: thumb ? "image/jpeg" : meta.type });
}

export function mediaFileName(item: MediaItem, meta: MediaMeta, index: number): string {
  const folder = item.date ?? `thoughts/${item.thoughtId}`;
  const label = item.kind === "photo" ? "photo" : "audio";
  return `${folder}/${String(index + 1).padStart(2, "0")}-${label}.${extensionFor(meta.type)}`;
}

export async function mediaArchive(api: ApiClient, vault: Vault, progress: (done: number, total: number) => void = () => {}, fetcher: FetchBytes = fetchBytes): Promise<{ blob: Blob; count: number; skipped: number }> {
  const list = await listMedia(api, null);
  const files: ZipFile[] = [];
  const names: string[] = [];
  const perFolder = new Map<string, number>();
  let skipped = 0;
  progress(0, list.items.length);
  for (const [done, item] of list.items.entries()) {
    try {
      const meta = await openMeta(vault, item);
      const blob = await openMedia(vault, item, meta, false, fetcher);
      const folder = item.date ?? `thoughts/${item.thoughtId}`;
      const index = perFolder.get(folder) ?? 0;
      perFolder.set(folder, index + 1);
      names.push(mediaFileName(item, meta, index));
      files.push({ name: "", data: new Uint8Array(await blob.arrayBuffer()), modified: new Date(item.createdAt) });
    } catch {
      skipped++;
    }
    progress(done + 1, list.items.length);
  }
  uniqueNames(names).forEach((name, index) => { files[index].name = name; });
  return { blob: zip(files), count: files.length, skipped };
}

export function downloadBlob(name: string, blob: Blob) {
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = name;
  document.body.appendChild(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
}
