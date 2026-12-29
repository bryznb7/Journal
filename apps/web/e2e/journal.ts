import { expect, type APIRequestContext, type Page } from "@playwright/test";
import { test as base } from "./browser";
import backup from "./fixtures/daybook-backup.json";
import { API_CONTRACT } from "../lib/api";
import { readPlainBackup, sealBackup } from "../lib/backup";
import { deriveSecrets, importJournalKey, type Field } from "../lib/crypto";
import type { MemoryItem } from "../lib/types";
import { createVault, openEntry, sealDay, sealWish, UNCATEGORIZED, type Vault } from "../lib/vault";

const origin = () => process.env.DAYBOOK_E2E_BASE_URL!;
export const writeHeaders = () => ({ origin: origin(), "X-Nowment-Contract": String(API_CONTRACT) });
const journalKey = () => new Uint8Array(Buffer.from(process.env.DAYBOOK_E2E_JOURNAL_KEY ?? "", "base64url"));
const userId = () => Number(process.env.DAYBOOK_E2E_USER_ID);

let vault: Promise<Vault> | undefined;
export const journalVault = () => (vault ??= importJournalKey(journalKey()).then((key) => createVault(key, userId())));

export const authSecret = async (email: string, password: string) => (await deriveSecrets(email, password)).authSecret;

export const openOfflinePage = (page: Page) => page.goto("/offline.html");

export async function trustDevice(page: Page) {
  await openOfflinePage(page);
  await storeJournalKey(page, "nowment-keys");
}

export async function storeJournalKey(page: Page, database: string) {
  await page.evaluate(async ({ raw, id, name }) => {
    const key = await crypto.subtle.importKey("raw", new Uint8Array(raw), { name: "AES-GCM", length: 256 }, false, ["encrypt", "decrypt"]);
    const db = await new Promise<IDBDatabase>((resolve, reject) => {
      const request = indexedDB.open(name, 1);
      request.onupgradeneeded = () => request.result.createObjectStore("keys");
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
    await new Promise<void>((resolve, reject) => {
      const transaction = db.transaction("keys", "readwrite");
      transaction.objectStore("keys").put(key, id);
      transaction.oncomplete = () => resolve();
      transaction.onerror = () => reject(transaction.error);
    });
    db.close();
  }, { raw: [...journalKey()], id: userId(), name: database });
}

export async function restoreBackup(request: APIRequestContext, plain: unknown = backup) {
  const sealed = await sealBackup(await journalVault(), readPlainBackup(plain));
  const response = await request.post("/api/restore", { headers: writeHeaders(), data: sealed });
  expect(response.ok(), `Synthetic restore failed with HTTP ${response.status()}`).toBeTruthy();
}

export async function saveDay(request: APIRequestContext, date: string, content: string) {
  const sealed = await sealDay(await journalVault(), date, content);
  return request.put(`/api/journal/${date}`, { headers: writeHeaders(), data: { ...sealed, base: "" } });
}

export async function readDay(request: APIRequestContext, date: string): Promise<string> {
  const response = await request.get(`/api/journal/${date}`);
  expect(response.ok(), `Reading ${date} failed with HTTP ${response.status()}`).toBeTruthy();
  return (await openEntry(await journalVault(), await response.json())).content;
}

export const openSealed = async (field: Field, value: string, scope?: string) => (await journalVault()).open(field, value, scope);

export async function sealWishes<T extends { title?: string; notes?: string; category?: string }>(items: T[]): Promise<T[]> {
  const vault = await journalVault();
  return Promise.all(items.map((item) => sealWish(vault, item)));
}

export async function sealMemories(items: MemoryItem[]): Promise<MemoryItem[]> {
  const vault = await journalVault();
  return Promise.all(items.map(async (item) => {
    if (item.kind === "journal") return { ...item, excerpt: await vault.seal("journal-excerpt", item.excerpt, item.date) };
    const [title, excerpt, typeName] = await Promise.all([
      item.title === null ? null : vault.seal("thought-title", item.title),
      vault.seal("thought-excerpt", item.excerpt),
      item.typeName === UNCATEGORIZED ? item.typeName : vault.seal("type", item.typeName)
    ]);
    return { ...item, title, excerpt, typeName };
  }));
}

export const test = base.extend({
  page: async ({ page }, provide) => {
    await trustDevice(page);
    await provide(page);
  }
});

export { expect, userId };
