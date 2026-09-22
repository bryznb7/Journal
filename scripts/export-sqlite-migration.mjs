import { lstat, link, mkdtemp, rm, unlink, writeFile } from 'node:fs/promises';
import { randomUUID } from 'node:crypto';
import { basename, dirname, join } from 'node:path';
import { pathToFileURL } from 'node:url';
import Database from 'better-sqlite3';

export async function exportSQLiteMigration({ sourcePath, outputPath, now = new Date(), linkFile = link }) {
  validatePath(sourcePath, 'source path');
  validatePath(outputPath, 'output path');
  if (!(now instanceof Date) || Number.isNaN(now.getTime())) throw new Error('Invalid export date.');
  await requireSource(sourcePath);
  await requireMissingOutput(outputPath);

  const outputDirectory = dirname(outputPath);
  const temporaryDirectory = await mkdtemp(join(outputDirectory, '.daybook-migration-'));
  const snapshotPath = join(temporaryDirectory, 'snapshot.db');
  const partialPath = join(outputDirectory, `.${basename(outputPath)}.daybook-migration-${randomUUID()}.partial`);
  try {
    const source = new Database(sourcePath, { readonly: true, fileMustExist: true });
    try {
      validateDatabase(source);
      await source.backup(snapshotPath);
    } finally {
      source.close();
    }

    const snapshot = new Database(snapshotPath, { readonly: true, fileMustExist: true });
    let document;
    try {
      validateDatabase(snapshot);
      document = readDocument(snapshot, now);
    } finally {
      snapshot.close();
    }

    await writeFile(partialPath, `${JSON.stringify(document)}\n`, { encoding: 'utf8', flag: 'wx', mode: 0o600 });
    await linkFile(partialPath, outputPath);
    await unlink(partialPath);
    return document;
  } finally {
    await rm(temporaryDirectory, { recursive: true, force: true });
    await rm(partialPath, { force: true });
  }
}

function validatePath(value, field) {
  if (typeof value !== 'string' || value.trim() === '') throw new Error(`Invalid ${field}.`);
}

async function requireSource(sourcePath) {
  try {
    await lstat(sourcePath);
  } catch (error) {
    if (error.code === 'ENOENT') throw new Error('Source database does not exist.');
    throw error;
  }
}

async function requireMissingOutput(outputPath) {
  try {
    await lstat(outputPath);
  } catch (error) {
    if (error.code === 'ENOENT') return;
    throw error;
  }
  throw new Error('Output path already exists.');
}

function validateDatabase(database) {
  if (database.pragma('user_version', { simple: true }) !== 5) throw new Error('SQLite source must use schema version 5.');
  if (database.pragma('integrity_check', { simple: true }) !== 'ok') throw new Error('SQLite integrity check failed.');
  if (database.pragma('foreign_key_check').length !== 0) throw new Error('SQLite foreign key check failed.');
}

function readDocument(database, now) {
  return {
    formatVersion: 1,
    sqliteSchemaVersion: 5,
    exportedAt: now.toISOString(),
    tables: {
      users: database.prepare('SELECT id, clerk_user_id AS clerkUserId, created_at AS createdAt FROM users ORDER BY id').all().map((row) => ({ ...row, id: safeID(row.id, 'users.id') })),
      appSettings: database.prepare('SELECT user_id AS userId, appearance_mode AS appearanceMode, accent_color AS accentColor, birth_date AS birthDate FROM app_settings ORDER BY user_id').all().map((row) => ({ ...row, userId: safeID(row.userId, 'appSettings.userId') })),
      dailyEntries: database.prepare('SELECT user_id AS userId, date, content, created_at AS createdAt, updated_at AS updatedAt FROM daily_entries ORDER BY user_id, date').all().map((row) => ({ ...row, userId: safeID(row.userId, 'dailyEntries.userId') })),
      thoughtTypes: database.prepare('SELECT id, user_id AS userId, name FROM thought_types ORDER BY user_id, id').all().map((row) => ({ ...row, id: safeID(row.id, 'thoughtTypes.id'), userId: safeID(row.userId, 'thoughtTypes.userId') })),
      thoughts: database.prepare('SELECT id, user_id AS userId, type_id AS typeId, title, content, created_at AS createdAt, updated_at AS updatedAt FROM thoughts ORDER BY user_id, id').all().map((row) => ({ ...row, id: safeID(row.id, 'thoughts.id'), userId: safeID(row.userId, 'thoughts.userId'), typeId: row.typeId === null ? null : safeID(row.typeId, 'thoughts.typeId') })),
      wishlistItems: database.prepare('SELECT id, user_id AS userId, title, notes, timeframe, starts_on AS startsOn, ends_on AS endsOn, completed_at AS completedAt, category, progress, dropped_at AS droppedAt, created_at AS createdAt, updated_at AS updatedAt FROM wishlist_items ORDER BY user_id, id').all().map((row) => ({ ...row, id: safeID(row.id, 'wishlistItems.id'), userId: safeID(row.userId, 'wishlistItems.userId') }))
    }
  };
}

function safeID(value, field) {
  if (!Number.isSafeInteger(value) || value <= 0) throw new Error(`Invalid ${field}.`);
  return value;
}

async function main() {
  const [sourcePath, outputPath, ...extra] = process.argv.slice(2);
  if (extra.length !== 0 || sourcePath === undefined || outputPath === undefined) throw new Error('Usage: node scripts/export-sqlite-migration.mjs <source.db> <output.json>');
  const document = await exportSQLiteMigration({ sourcePath, outputPath });
  console.log(`${outputPath} users=${document.tables.users.length} appSettings=${document.tables.appSettings.length} dailyEntries=${document.tables.dailyEntries.length} thoughtTypes=${document.tables.thoughtTypes.length} thoughts=${document.tables.thoughts.length} wishlistItems=${document.tables.wishlistItems.length}`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((error) => {
    console.error(error.message);
    process.exitCode = 1;
  });
}
