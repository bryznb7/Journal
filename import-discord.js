import { copyFile, mkdir, readFile, stat } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { openJournalDb } from './journal-db.js';

const taipeiDate = new Intl.DateTimeFormat('en-CA', {
  timeZone: 'Asia/Taipei', year: 'numeric', month: '2-digit', day: '2-digit'
});

function timestampDate(timestamp) {
  if (typeof timestamp !== 'string' || !/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/.test(timestamp)) throw new Error('Discord message has an invalid Timestamp.');
  const parsed = new Date(`${timestamp.replace(' ', 'T')}Z`);
  if (Number.isNaN(parsed.valueOf())) throw new Error('Discord message has an invalid Timestamp.');
  const parts = Object.fromEntries(taipeiDate.formatToParts(parsed).map(({ type, value }) => [type, value]));
  return `${parts.year}-${parts.month}-${parts.day}`;
}

export function importDiscordMessages(journal, userId, messages, now) {
  if (!journal || !Number.isSafeInteger(userId) || userId < 1 || !Array.isArray(messages) || !(now instanceof Date) || Number.isNaN(now.valueOf())) throw new TypeError('Invalid Discord import.');
  const grouped = new Map();
  for (const message of messages) {
    if (!message || typeof message !== 'object' || typeof message.Contents !== 'string') throw new Error('Discord message has invalid contents.');
    if (!message.Contents.trim()) continue;
    const date = timestampDate(message.Timestamp);
    const entries = grouped.get(date) ?? [];
    entries.push({ timestamp: message.Timestamp, id: message.ID ?? 0, content: message.Contents });
    grouped.set(date, entries);
  }
  let imported = 0;
  let skipped = 0;
  for (const [date, entries] of grouped) {
    if (journal.getDailyEntry(userId, date).content.trim()) {
      skipped += 1;
      continue;
    }
    entries.sort((left, right) => left.timestamp.localeCompare(right.timestamp) || Number(left.id) - Number(right.id));
    journal.saveDailyEntry(userId, date, entries.map(({ content }) => content).join('\n\n'), now);
    imported += 1;
  }
  return { imported, skipped };
}

async function exists(filePath) {
  try { await stat(filePath); return true; } catch { return false; }
}

async function main() {
  const [source] = process.argv.slice(2);
  if (!source) throw new Error('Usage: node import-discord.js <messages.json>');
  const legacyClerkUserId = process.env.DAYBOOK_LEGACY_CLERK_USER_ID?.trim();
  if (!legacyClerkUserId) throw new Error('DAYBOOK_LEGACY_CLERK_USER_ID is required to select the Discord import owner.');
  const baseDir = path.dirname(fileURLToPath(import.meta.url));
  const databasePath = path.join(baseDir, 'data', 'journal.db');
  await mkdir(path.dirname(databasePath), { recursive: true });
  if (await exists(databasePath)) {
    const backupPath = path.join(baseDir, 'data', `journal-before-discord-import-${new Date().toISOString().replace(/[:.]/g, '-')}.db`);
    await copyFile(databasePath, backupPath);
    console.log(`Backup: ${backupPath}`);
  }
  const messages = JSON.parse(await readFile(path.resolve(source), 'utf8'));
  const journal = openJournalDb({ filePath: databasePath, beforeRestorePath: path.join(baseDir, 'data', 'journal-before-restore.db'), legacyClerkUserId });
  try {
    const now = new Date();
    const userId = journal.resolveUser(legacyClerkUserId, now);
    const result = importDiscordMessages(journal, userId, messages, now);
    console.log(`Imported ${result.imported} dates; skipped ${result.skipped} existing dates.`);
  } finally {
    journal.close();
  }
}

if (import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((error) => {
    console.error(error.message);
    process.exitCode = 1;
  });
}
