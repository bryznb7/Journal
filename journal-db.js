import Database from 'better-sqlite3';
import { rm } from 'node:fs/promises';

const maxTextLength = 2 * 1024 * 1024;
const defaultSettings = { appearanceMode: 'system', accentColor: 'green', birthDate: null };
const appearanceModes = new Set(['light', 'dark', 'system']);
const accentColors = new Set(['green', 'blue', 'plum', 'terracotta', 'gold']);
const memoriesPageSize = 20;

function backupInvalid(message) {
  const error = new Error(message);
  error.code = 'invalid_backup';
  return error;
}

function isObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function exactKeys(value, keys) {
  return isObject(value) && Object.keys(value).length === keys.length && keys.every((key) => Object.hasOwn(value, key));
}

function backupDate(value) {
  try { return validDate(value); } catch { throw backupInvalid('Backup contains an invalid date.'); }
}

function backupTimestamp(value) {
  if (!isCanonicalTimestamp(value)) throw backupInvalid('Backup contains an invalid timestamp.');
  return value;
}

function isCanonicalTimestamp(value) {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/.test(value)) return false;
  const date = new Date(value);
  return !Number.isNaN(date.valueOf()) && date.toISOString() === value;
}

function sqliteNoCase(value) {
  return value.replace(/[A-Z]/g, (letter) => letter.toLowerCase());
}

function backupText(value, limit = maxTextLength) {
  if (typeof value !== 'string' || value.length > limit) throw backupInvalid('Backup contains invalid text.');
  return value;
}

function backupId(value) {
  if (!Number.isSafeInteger(value) || value < 1) throw backupInvalid('Backup contains an invalid identifier.');
  return value;
}

function validateBackup(backup) {
  const arrays = ['dailyEntries', 'thoughtTypes', 'thoughts', 'wishlistItems'];
  const legacy = backup?.schemaVersion === 1;
  if (!exactKeys(backup, legacy ? ['schemaVersion', 'exportedAt', ...arrays] : ['schemaVersion', 'exportedAt', 'settings', ...arrays]) || ![1, 2, 3, 4].includes(backup.schemaVersion)) throw backupInvalid('Unsupported backup schema.');
  backupTimestamp(backup.exportedAt);
  if (arrays.some((key) => !Array.isArray(backup[key]))) throw backupInvalid('Backup contains invalid data arrays.');
  const settings = legacy ? defaultSettings : backupSettings(backup.settings, backup.schemaVersion);

  const dates = new Set();
  const dailyEntries = backup.dailyEntries.map((item) => {
    if (!exactKeys(item, ['date', 'content', 'createdAt', 'updatedAt'])) throw backupInvalid('Backup contains an invalid daily entry.');
    const date = backupDate(item.date);
    if (dates.has(date)) throw backupInvalid('Backup contains duplicate daily entries.');
    dates.add(date);
    return { date, content: backupText(item.content), createdAt: backupTimestamp(item.createdAt), updatedAt: backupTimestamp(item.updatedAt) };
  });

  const typeIds = new Set();
  const typeNames = new Set();
  const thoughtTypes = backup.thoughtTypes.map((item) => {
    if (!exactKeys(item, ['id', 'name'])) throw backupInvalid('Backup contains an invalid thought type.');
    const id = backupId(item.id);
    const name = backupText(item.name, 50);
    if (!name.trim() || name !== name.trim() || typeIds.has(id) || typeNames.has(sqliteNoCase(name))) throw backupInvalid('Backup contains duplicate or invalid thought types.');
    typeIds.add(id);
    typeNames.add(sqliteNoCase(name));
    return { id, name };
  });

  const thoughtIds = new Set();
  const thoughts = backup.thoughts.map((item) => {
    if (!exactKeys(item, ['id', 'typeId', 'title', 'content', 'createdAt', 'updatedAt'])) throw backupInvalid('Backup contains an invalid thought.');
    const id = backupId(item.id);
    if (thoughtIds.has(id) || (item.typeId !== null && (!Number.isSafeInteger(item.typeId) || !typeIds.has(item.typeId)))) throw backupInvalid('Backup contains duplicate thoughts or missing thought types.');
    if (item.title !== null && (typeof item.title !== 'string' || item.title.length > 200)) throw backupInvalid('Backup contains an invalid thought title.');
    thoughtIds.add(id);
    return { id, typeId: item.typeId, title: item.title, content: backupText(item.content), createdAt: backupTimestamp(item.createdAt), updatedAt: backupTimestamp(item.updatedAt) };
  });

  const wishlistIds = new Set();
  const wishlistItems = backup.wishlistItems.map((item) => {
    const keys = legacy
      ? ['id', 'title', 'notes', 'timeframe', 'startsOn', 'endsOn', 'completedAt', 'createdAt', 'updatedAt']
      : ['id', 'title', 'notes', 'timeframe', 'category', 'progress', 'startsOn', 'endsOn', 'completedAt', 'droppedAt', 'createdAt', 'updatedAt'];
    if (!exactKeys(item, keys)) throw backupInvalid('Backup contains an invalid wishlist item.');
    const id = backupId(item.id);
    const title = backupText(item.title, 200);
    const notes = backupText(item.notes);
    const startsOn = backupDate(item.startsOn);
    const endsOn = backupDate(item.endsOn);
    if (!title.trim() || wishlistIds.has(id) || !['day', 'week', 'year', 'custom'].includes(item.timeframe) || endsOn < startsOn || (item.timeframe !== 'custom' && endsOn !== legacyPresetEndDate(item.timeframe, startsOn))) throw backupInvalid('Backup contains an invalid wishlist item.');
    if (item.completedAt !== null) backupTimestamp(item.completedAt);
    const category = legacy ? 'Uncategorized' : backupText(item.category, 50).trim();
    const progress = legacy ? (item.completedAt ? 100 : 0) : item.progress;
    const droppedAt = legacy ? null : item.droppedAt;
    if (!category || !Number.isInteger(progress) || progress < 0 || progress > 100 || (droppedAt !== null && !isCanonicalTimestamp(droppedAt)) || (item.completedAt !== null && droppedAt !== null)) throw backupInvalid('Backup contains an invalid wishlist item.');
    wishlistIds.add(id);
    return { id, title, notes, timeframe: 'custom', category, progress, startsOn, endsOn, completedAt: item.completedAt, droppedAt, createdAt: backupTimestamp(item.createdAt), updatedAt: backupTimestamp(item.updatedAt) };
  });
  return { dailyEntries, thoughtTypes, thoughts, wishlistItems, settings };
}

function birthDateInput(value, fail = invalid) {
  if (value === null) return null;
  try { validDate(value); } catch { throw fail('Invalid birth date.'); }
  const today = new Date();
  if (value > `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, '0')}-${String(today.getDate()).padStart(2, '0')}`) throw fail('Birth date cannot be in the future.');
  return value;
}

function backupSettings(settings, version) {
  const hasBirthDate = version >= 3;
  if (!exactKeys(settings, hasBirthDate ? ['appearanceMode', 'accentColor', 'birthDate'] : ['appearanceMode', 'accentColor']) || !appearanceModes.has(settings.appearanceMode) || !accentColors.has(settings.accentColor)) throw backupInvalid('Backup contains invalid settings.');
  return { ...settings, birthDate: hasBirthDate ? birthDateInput(settings.birthDate, backupInvalid) : null };
}

function settingsInput(settings, savedBirthDate) {
  const hasBirthDate = exactKeys(settings, ['appearanceMode', 'accentColor', 'birthDate']);
  if (!hasBirthDate && !exactKeys(settings, ['appearanceMode', 'accentColor'])) throw invalid('Invalid settings.');
  if (!appearanceModes.has(settings.appearanceMode)) throw invalid('Invalid appearance mode.');
  if (!accentColors.has(settings.accentColor)) throw invalid('Invalid accent color.');
  return { ...settings, birthDate: hasBirthDate ? birthDateInput(settings.birthDate) : savedBirthDate };
}

function validDate(value) {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) throw invalid('Invalid date');
  const date = new Date(`${value}T00:00:00Z`);
  if (Number.isNaN(date.valueOf()) || date.toISOString().slice(0, 10) !== value) throw invalid('Invalid date');
  return value;
}

function addDays(dateString, days) {
  const date = new Date(`${dateString}T00:00:00Z`);
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString().slice(0, 10);
}

function legacyPresetEndDate(timeframe, startsOn) {
  validDate(startsOn);
  if (timeframe === 'day') return startsOn;
  if (timeframe === 'week') return addDays(startsOn, 6);
  if (timeframe === 'year') {
    const date = new Date(`${startsOn}T00:00:00Z`);
    date.setUTCFullYear(date.getUTCFullYear() + 1);
    date.setUTCDate(date.getUTCDate() - 1);
    return date.toISOString().slice(0, 10);
  }
  throw invalid('Invalid wishlist timeframe.');
}

export function wishlistState(item, today) {
  validDate(today);
  if (item.completedAt) return 'complete';
  if (item.droppedAt) return 'dropped';
  if (today < item.startsOn) return 'upcoming';
  if (today <= item.endsOn) return 'active';
  return 'overdue';
}

function entry(row, date) {
  return row ? {
    date: row.date,
    content: row.content,
    createdAt: row.created_at,
    updatedAt: row.updated_at
  } : { date, content: '', createdAt: null, updatedAt: null };
}

function invalid(message) {
  const error = new Error(message);
  error.code = 'invalid_input';
  return error;
}

function memoryTimeZone(value) {
  if (typeof value !== 'string' || !value || value.length > 100) throw invalid('Invalid time zone.');
  try { new Intl.DateTimeFormat('en', { timeZone: value }).format(); }
  catch { throw invalid('Invalid time zone.'); }
  return value;
}

function memoryDate(timestamp, formatter) {
  const parts = Object.fromEntries(formatter.formatToParts(new Date(timestamp)).map(({ type, value }) => [type, value]));
  return `${parts.year}-${parts.month}-${parts.day}`;
}

function memoryExcerpt(value) {
  const text = value.trim().replace(/\s+/gu, ' ');
  return text.length > 320 ? `${text.slice(0, 319).trimEnd()}…` : text;
}

function decodeMemoryCursor(value, timeZone) {
  if (value === null || value === '') return { journalBefore: null, thoughtBefore: null };
  if (typeof value !== 'string' || value.length > 1000 || !/^[A-Za-z0-9_-]+$/u.test(value)) throw invalid('Invalid memories cursor.');
  let cursor;
  try { cursor = JSON.parse(Buffer.from(value, 'base64url').toString('utf8')); }
  catch { throw invalid('Invalid memories cursor.'); }
  if (!exactKeys(cursor, ['v', 'timeZone', 'journalBefore', 'thoughtBefore']) || cursor.v !== 1 || cursor.timeZone !== timeZone) throw invalid('Invalid memories cursor.');
  if (cursor.journalBefore !== null) validDate(cursor.journalBefore);
  if (cursor.thoughtBefore !== null && (!exactKeys(cursor.thoughtBefore, ['createdAt', 'id']) || !isCanonicalTimestamp(cursor.thoughtBefore.createdAt) || !Number.isSafeInteger(cursor.thoughtBefore.id) || cursor.thoughtBefore.id < 1)) throw invalid('Invalid memories cursor.');
  return { journalBefore: cursor.journalBefore, thoughtBefore: cursor.thoughtBefore };
}

function encodeMemoryCursor(timeZone, positions) {
  return Buffer.from(JSON.stringify({ v: 1, timeZone, ...positions })).toString('base64url');
}

function likePattern(query) {
  return `%${query.toLowerCase().replace(/[\\%_]/g, '\\$&')}%`;
}

function thoughtTypeName(name) {
  if (typeof name !== 'string') throw invalid('Invalid thought type.');
  const trimmed = name.trim();
  if (!trimmed || trimmed.length > 50) throw invalid('Invalid thought type.');
  return trimmed;
}

function thoughtInput(userId, input, typeExists) {
  if (!input || typeof input !== 'object' || typeof input.content !== 'string' || !(input.now instanceof Date) || Number.isNaN(input.now.valueOf())) {
    throw invalid('Invalid thought.');
  }
  if (input.title !== null && input.title !== undefined && (typeof input.title !== 'string' || input.title.length > 200)) throw invalid('Invalid title.');
  if (input.typeId !== null && (!Number.isSafeInteger(input.typeId) || input.typeId < 1 || !typeExists.get(userId, input.typeId))) throw invalid('Invalid thought type.');
  return { typeId: input.typeId ?? null, title: input.title || null, content: input.content, timestamp: input.now.toISOString() };
}

function thought(row) {
  return row ? {
    id: row.id,
    typeId: row.type_id,
    typeName: row.type_name ?? 'Uncategorized',
    title: row.title,
    content: row.content,
    createdAt: row.created_at,
    updatedAt: row.updated_at
  } : null;
}

function wishlistInput(input) {
  if (!input || typeof input !== 'object' || typeof input.title !== 'string' || typeof input.notes !== 'string' || !(input.now instanceof Date) || Number.isNaN(input.now.valueOf())) {
    throw invalid('Invalid wishlist item.');
  }
  const title = input.title.trim();
  if (!title || title.length > 200) throw invalid('Invalid wishlist title.');
  const category = input.category ?? 'Uncategorized';
  if (typeof category !== 'string') throw invalid('Invalid wishlist category.');
  const trimmedCategory = category.trim();
  if (!trimmedCategory || trimmedCategory.length > 50) throw invalid('Invalid wishlist category.');
  const progress = input.progress ?? 0;
  if (!Number.isInteger(progress) || progress < 0 || progress > 100) throw invalid('Invalid wishlist progress.');
  const startsOn = validDate(input.startsOn);
  let endsOn;
  try { endsOn = validDate(input.endsOn); } catch { throw invalid('Invalid date range.'); }
  if (endsOn < startsOn) {
    const error = invalid('Invalid date range.');
    error.code = 'invalid_date_range';
    throw error;
  }
  const completedAt = input.completedAt ?? null;
  const droppedAt = input.droppedAt ?? null;
  if (completedAt !== null && !isCanonicalTimestamp(completedAt)) throw invalid('Invalid completion date.');
  if (droppedAt !== null && !isCanonicalTimestamp(droppedAt)) throw invalid('Invalid drop date.');
  if (completedAt !== null && droppedAt !== null) throw invalid('Invalid wishlist status.');
  return { title, notes: input.notes, category: trimmedCategory, progress, startsOn, endsOn, completedAt, droppedAt, timestamp: input.now.toISOString() };
}

function wishlist(row, today) {
  return row ? {
    id: row.id,
    title: row.title,
    notes: row.notes,
    category: row.category,
    progress: row.progress,
    startsOn: row.starts_on,
    endsOn: row.ends_on,
    completedAt: row.completed_at,
    droppedAt: row.dropped_at,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    state: wishlistState({ startsOn: row.starts_on, endsOn: row.ends_on, completedAt: row.completed_at, droppedAt: row.dropped_at }, today)
  } : null;
}

export function openJournalDb({ filePath, beforeRestorePath, legacyClerkUserId }) {
  const sqlite = new Database(filePath);
  sqlite.pragma('foreign_keys = ON');
  const version = sqlite.pragma('user_version', { simple: true });
  if (version > 5) {
    sqlite.close();
    throw new Error('Unsupported database schema version.');
  }
  const hasTables = sqlite.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' LIMIT 1").get();
  const createVersion1Schema = () => sqlite.exec(`
    CREATE TABLE IF NOT EXISTS daily_entries (
      date TEXT PRIMARY KEY,
      content TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS thought_types (
      id INTEGER PRIMARY KEY,
      name TEXT NOT NULL COLLATE NOCASE UNIQUE CHECK(length(trim(name)) BETWEEN 1 AND 50)
    );
    CREATE TABLE IF NOT EXISTS thoughts (
      id INTEGER PRIMARY KEY,
      type_id INTEGER REFERENCES thought_types(id) ON DELETE SET NULL,
      title TEXT CHECK(title IS NULL OR length(title) <= 200),
      content TEXT NOT NULL,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS thoughts_type_updated ON thoughts(type_id, updated_at DESC);
    CREATE TABLE IF NOT EXISTS wishlist_items (
      id INTEGER PRIMARY KEY,
      title TEXT NOT NULL CHECK(length(trim(title)) BETWEEN 1 AND 200),
      notes TEXT NOT NULL DEFAULT '',
      timeframe TEXT NOT NULL CHECK(timeframe IN ('day', 'week', 'year', 'custom')),
      starts_on TEXT NOT NULL,
      ends_on TEXT NOT NULL CHECK(ends_on >= starts_on),
      completed_at TEXT,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );
  `);
  const createVersion4Schema = () => sqlite.exec(`
    CREATE TABLE users (id INTEGER PRIMARY KEY, clerk_user_id TEXT NOT NULL UNIQUE CHECK(length(trim(clerk_user_id)) > 0), created_at TEXT NOT NULL);
    CREATE TABLE daily_entries (user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE, date TEXT NOT NULL, content TEXT NOT NULL DEFAULT '', created_at TEXT NOT NULL, updated_at TEXT NOT NULL, PRIMARY KEY (user_id, date));
    CREATE TABLE thought_types (id INTEGER PRIMARY KEY, user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE, name TEXT NOT NULL COLLATE NOCASE CHECK(length(trim(name)) BETWEEN 1 AND 50), UNIQUE (user_id, name));
    CREATE TABLE thoughts (id INTEGER PRIMARY KEY, user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE, type_id INTEGER REFERENCES thought_types(id) ON DELETE SET NULL, title TEXT CHECK(title IS NULL OR length(title) <= 200), content TEXT NOT NULL, created_at TEXT NOT NULL, updated_at TEXT NOT NULL);
    CREATE INDEX thoughts_user_type_updated ON thoughts(user_id, type_id, updated_at DESC);
    CREATE INDEX thoughts_user_created ON thoughts(user_id, created_at DESC, id DESC);
    CREATE TABLE wishlist_items (id INTEGER PRIMARY KEY, user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE, title TEXT NOT NULL CHECK(length(trim(title)) BETWEEN 1 AND 200), notes TEXT NOT NULL DEFAULT '', timeframe TEXT NOT NULL CHECK(timeframe = 'custom'), starts_on TEXT NOT NULL, ends_on TEXT NOT NULL CHECK(ends_on >= starts_on), completed_at TEXT, category TEXT NOT NULL DEFAULT 'Uncategorized', progress INTEGER NOT NULL DEFAULT 0 CHECK(progress BETWEEN 0 AND 100), dropped_at TEXT, created_at TEXT NOT NULL, updated_at TEXT NOT NULL);
    CREATE INDEX wishlist_user_dates ON wishlist_items(user_id, starts_on, ends_on, id);
    CREATE TABLE app_settings (user_id INTEGER PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE, appearance_mode TEXT NOT NULL CHECK(appearance_mode IN ('light', 'dark', 'system')), accent_color TEXT NOT NULL CHECK(accent_color IN ('green', 'blue', 'plum', 'terracotta', 'gold')), birth_date TEXT);
  `);
  try { sqlite.transaction(() => {
    if (version === 5) return;
    if (version === 4) {
      sqlite.exec('CREATE INDEX thoughts_user_created ON thoughts(user_id, created_at DESC, id DESC)');
      sqlite.pragma('user_version = 5');
      return;
    }
    if (version === 0 && !hasTables) {
      createVersion4Schema();
      sqlite.pragma('user_version = 5');
      return;
    }
    if (version === 0) {
      createVersion1Schema();
      sqlite.exec("UPDATE wishlist_items SET timeframe = 'custom' WHERE timeframe <> 'custom'; DROP INDEX IF EXISTS wishlist_timeframe_dates");
      sqlite.pragma('user_version = 1');
    }
    if (version <= 1) sqlite.exec(`
      ALTER TABLE wishlist_items ADD COLUMN category TEXT NOT NULL DEFAULT 'Uncategorized';
      ALTER TABLE wishlist_items ADD COLUMN progress INTEGER NOT NULL DEFAULT 0 CHECK(progress BETWEEN 0 AND 100);
      ALTER TABLE wishlist_items ADD COLUMN dropped_at TEXT;
      CREATE TABLE app_settings (
        id INTEGER PRIMARY KEY CHECK(id = 1),
        appearance_mode TEXT NOT NULL CHECK(appearance_mode IN ('light', 'dark', 'system')),
        accent_color TEXT NOT NULL CHECK(accent_color IN ('green', 'blue', 'plum', 'terracotta', 'gold'))
      );
      INSERT INTO app_settings (id, appearance_mode, accent_color) VALUES (1, 'system', 'green');
      PRAGMA user_version = 2;
    `);
    if (version <= 2) sqlite.exec(`
      ALTER TABLE app_settings ADD COLUMN birth_date TEXT;
      PRAGMA user_version = 3;
    `);
    const tables = ['daily_entries', 'thought_types', 'thoughts', 'wishlist_items', 'app_settings'];
    const populated = tables.slice(0, 4).some((table) => sqlite.prepare(`SELECT 1 FROM ${table} LIMIT 1`).get()) ||
      Boolean(sqlite.prepare("SELECT 1 FROM app_settings WHERE appearance_mode <> 'system' OR accent_color <> 'green' OR birth_date IS NOT NULL").get());
    const owner = typeof legacyClerkUserId === 'string' ? legacyClerkUserId.trim() : '';
    if (populated && !owner) throw new Error('DAYBOOK_LEGACY_CLERK_USER_ID is required to assign existing journal data before migration.');
    for (const table of tables) sqlite.exec(`ALTER TABLE ${table} RENAME TO legacy_${table}`);
    createVersion4Schema();
    if (populated) {
      const userId = Number(sqlite.prepare('INSERT INTO users (clerk_user_id, created_at) VALUES (?, ?)').run(owner, new Date().toISOString()).lastInsertRowid);
      sqlite.prepare('INSERT INTO daily_entries SELECT ?, date, content, created_at, updated_at FROM legacy_daily_entries').run(userId);
      sqlite.prepare('INSERT INTO thought_types SELECT id, ?, name FROM legacy_thought_types').run(userId);
      sqlite.prepare('INSERT INTO thoughts SELECT id, ?, type_id, title, content, created_at, updated_at FROM legacy_thoughts').run(userId);
      sqlite.prepare("INSERT INTO wishlist_items SELECT id, ?, title, notes, 'custom', starts_on, ends_on, completed_at, category, progress, dropped_at, created_at, updated_at FROM legacy_wishlist_items").run(userId);
      sqlite.prepare('INSERT INTO app_settings SELECT ?, appearance_mode, accent_color, birth_date FROM legacy_app_settings').run(userId);
    }
    for (const table of ['thoughts', 'thought_types', 'daily_entries', 'wishlist_items', 'app_settings']) sqlite.exec(`DROP TABLE legacy_${table}`);
    if (sqlite.pragma('foreign_key_check').length) throw new Error('Database migration found invalid foreign keys.');
    sqlite.pragma('user_version = 5');
  })(); } catch (error) {
    sqlite.close();
    throw error;
  }
  const findUser = sqlite.prepare('SELECT id FROM users WHERE clerk_user_id = ?');
  const createUser = sqlite.prepare('INSERT INTO users (clerk_user_id, created_at) VALUES (?, ?)');
  const createSettings = sqlite.prepare('INSERT INTO app_settings (user_id, appearance_mode, accent_color, birth_date) VALUES (?, ?, ?, ?)');
  const resolveUser = sqlite.transaction((clerkUserId, now) => {
    const existing = findUser.get(clerkUserId);
    if (existing) return existing.id;
    const id = Number(createUser.run(clerkUserId, now.toISOString()).lastInsertRowid);
    createSettings.run(id, 'system', 'green', null);
    return id;
  });
  const getEntry = sqlite.prepare('SELECT date, content, created_at, updated_at FROM daily_entries WHERE user_id = ? AND date = ?');
  const saveEntry = sqlite.prepare(`
    INSERT INTO daily_entries (user_id, date, content, created_at, updated_at) VALUES (?, ?, ?, ?, ?)
    ON CONFLICT(user_id, date) DO UPDATE SET content = excluded.content, updated_at = excluded.updated_at
  `);
  const monthEntries = sqlite.prepare("SELECT date FROM daily_entries WHERE user_id = ? AND date >= ? AND date < ? AND trim(content) <> '' ORDER BY date");
  const dashboardEntries = sqlite.prepare('SELECT date, content FROM daily_entries WHERE user_id = ? AND date >= ? AND date < ?');
  const streakEntries = sqlite.prepare("SELECT date FROM daily_entries WHERE user_id = ? AND date <= ? AND trim(content) <> '' ORDER BY date DESC");
  const listThoughtTypes = sqlite.prepare('SELECT id, name FROM thought_types WHERE user_id = ? ORDER BY name COLLATE NOCASE, id');
  const typeExists = sqlite.prepare('SELECT 1 FROM thought_types WHERE user_id = ? AND id = ?');
  const getThoughtType = sqlite.prepare('SELECT id, name FROM thought_types WHERE user_id = ? AND id = ?');
  const createThoughtType = sqlite.prepare('INSERT INTO thought_types (user_id, name) VALUES (?, ?)');
  const renameThoughtType = sqlite.prepare('UPDATE thought_types SET name = ? WHERE user_id = ? AND id = ?');
  const deleteThoughtType = sqlite.prepare('DELETE FROM thought_types WHERE user_id = ? AND id = ?');
  const getThought = sqlite.prepare(`
    SELECT thoughts.id, thoughts.type_id, thought_types.name AS type_name, thoughts.title, thoughts.content, thoughts.created_at, thoughts.updated_at
    FROM thoughts LEFT JOIN thought_types ON thought_types.id = thoughts.type_id AND thought_types.user_id = thoughts.user_id
    WHERE thoughts.user_id = ? AND thoughts.id = ?
  `);
  const createThought = sqlite.prepare('INSERT INTO thoughts (user_id, type_id, title, content, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)');
  const updateThought = sqlite.prepare('UPDATE thoughts SET type_id = ?, title = ?, content = ?, updated_at = ? WHERE user_id = ? AND id = ?');
  const deleteThought = sqlite.prepare('DELETE FROM thoughts WHERE user_id = ? AND id = ?');
  const searchThoughts = sqlite.prepare(`
    SELECT thoughts.id, thoughts.type_id, thought_types.name AS type_name, thoughts.title, thoughts.content, thoughts.created_at, thoughts.updated_at
    FROM thoughts LEFT JOIN thought_types ON thought_types.id = thoughts.type_id AND thought_types.user_id = thoughts.user_id
    WHERE thoughts.user_id = ? AND (lower(coalesce(thoughts.title, '')) LIKE ? ESCAPE '\\' OR lower(thoughts.content) LIKE ? ESCAPE '\\')
    ORDER BY thoughts.updated_at DESC, thoughts.id DESC
  `);
  const searchThoughtsByType = sqlite.prepare(`
    SELECT thoughts.id, thoughts.type_id, thought_types.name AS type_name, thoughts.title, thoughts.content, thoughts.created_at, thoughts.updated_at
    FROM thoughts LEFT JOIN thought_types ON thought_types.id = thoughts.type_id AND thought_types.user_id = thoughts.user_id
    WHERE thoughts.user_id = ? AND thoughts.type_id = ? AND (lower(coalesce(thoughts.title, '')) LIKE ? ESCAPE '\\' OR lower(thoughts.content) LIKE ? ESCAPE '\\')
    ORDER BY thoughts.updated_at DESC, thoughts.id DESC
  `);
  const recentThoughts = sqlite.prepare(`
    SELECT thoughts.id, thoughts.type_id, thought_types.name AS type_name, thoughts.title, thoughts.content, thoughts.created_at, thoughts.updated_at
    FROM thoughts LEFT JOIN thought_types ON thought_types.id = thoughts.type_id AND thought_types.user_id = thoughts.user_id
    WHERE thoughts.user_id = ?
    ORDER BY thoughts.updated_at DESC, thoughts.id DESC LIMIT 3
  `);
  const memoryText = (column) => `trim(${column}, char(9, 10, 11, 12, 13, 32, 160, 5760, 8192, 8193, 8194, 8195, 8196, 8197, 8198, 8199, 8200, 8201, 8202, 8232, 8233, 8239, 8287, 12288, 65279)) <> ''`;
  const hasJournalEntries = sqlite.prepare(`SELECT EXISTS(SELECT 1 FROM daily_entries WHERE user_id = ? AND ${memoryText('content')}) AS has_entries`);
  const firstMemoryEntries = sqlite.prepare(`SELECT date, content FROM daily_entries WHERE user_id = ? AND ${memoryText('content')} ORDER BY date DESC LIMIT ?`);
  const nextMemoryEntries = sqlite.prepare(`SELECT date, content FROM daily_entries WHERE user_id = ? AND ${memoryText('content')} AND date < ? ORDER BY date DESC LIMIT ?`);
  const firstMemoryThoughts = sqlite.prepare(`
    SELECT thoughts.id, thoughts.title, thoughts.content, thoughts.created_at, coalesce(thought_types.name, 'Uncategorized') AS type_name
    FROM thoughts LEFT JOIN thought_types ON thought_types.id = thoughts.type_id AND thought_types.user_id = thoughts.user_id
    WHERE thoughts.user_id = ? AND (${memoryText("coalesce(thoughts.title, '')")} OR ${memoryText('thoughts.content')})
    ORDER BY thoughts.created_at DESC, thoughts.id DESC LIMIT ?
  `);
  const nextMemoryThoughts = sqlite.prepare(`
    SELECT thoughts.id, thoughts.title, thoughts.content, thoughts.created_at, coalesce(thought_types.name, 'Uncategorized') AS type_name
    FROM thoughts LEFT JOIN thought_types ON thought_types.id = thoughts.type_id AND thought_types.user_id = thoughts.user_id
    WHERE thoughts.user_id = ? AND (${memoryText("coalesce(thoughts.title, '')")} OR ${memoryText('thoughts.content')})
      AND (thoughts.created_at < ? OR (thoughts.created_at = ? AND thoughts.id < ?))
    ORDER BY thoughts.created_at DESC, thoughts.id DESC LIMIT ?
  `);
  const searchJournal = sqlite.prepare(`
    SELECT date, content, created_at, updated_at FROM daily_entries
    WHERE user_id = ? AND lower(content) LIKE ? ESCAPE '\\'
    ORDER BY updated_at DESC, date DESC LIMIT 10
  `);
  const searchAllThoughts = sqlite.prepare(`
    SELECT thoughts.id, thoughts.type_id, thought_types.name AS type_name, thoughts.title, thoughts.content, thoughts.created_at, thoughts.updated_at
    FROM thoughts LEFT JOIN thought_types ON thought_types.id = thoughts.type_id AND thought_types.user_id = thoughts.user_id
    WHERE thoughts.user_id = ? AND (lower(coalesce(thoughts.title, '')) LIKE ? ESCAPE '\\' OR lower(thoughts.content) LIKE ? ESCAPE '\\' OR lower(coalesce(thought_types.name, '')) LIKE ? ESCAPE '\\')
    ORDER BY thoughts.updated_at DESC, thoughts.id DESC LIMIT 10
  `);
  const getWishlistItem = sqlite.prepare('SELECT id, title, notes, category, progress, starts_on, ends_on, completed_at, dropped_at, created_at, updated_at FROM wishlist_items WHERE user_id = ? AND id = ?');
  const createWishlistItem = sqlite.prepare("INSERT INTO wishlist_items (user_id, title, notes, category, progress, timeframe, starts_on, ends_on, completed_at, dropped_at, created_at, updated_at) VALUES (?, ?, ?, ?, ?, 'custom', ?, ?, ?, ?, ?, ?)");
  const updateWishlistItem = sqlite.prepare("UPDATE wishlist_items SET title = ?, notes = ?, category = ?, progress = ?, timeframe = 'custom', starts_on = ?, ends_on = ?, completed_at = ?, dropped_at = ?, updated_at = ? WHERE user_id = ? AND id = ?");
  const deleteWishlistItem = sqlite.prepare('DELETE FROM wishlist_items WHERE user_id = ? AND id = ?');
  const listWishlistItems = sqlite.prepare('SELECT id, title, notes, category, progress, starts_on, ends_on, completed_at, dropped_at, created_at, updated_at FROM wishlist_items WHERE user_id = ? ORDER BY starts_on, ends_on, id');
  const dashboardWishlist = sqlite.prepare('SELECT id, title, notes, category, progress, starts_on, ends_on, completed_at, dropped_at, created_at, updated_at FROM wishlist_items WHERE user_id = ?');
  const searchWishlist = sqlite.prepare(`
    SELECT id, title, notes, category, progress, starts_on, ends_on, completed_at, dropped_at, created_at, updated_at FROM wishlist_items
    WHERE user_id = ? AND (lower(title) LIKE ? ESCAPE '\\' OR lower(notes) LIKE ? ESCAPE '\\' OR lower(category) LIKE ? ESCAPE '\\')
    ORDER BY updated_at DESC, id DESC LIMIT 10
  `);
  const getSettings = sqlite.prepare('SELECT appearance_mode AS appearanceMode, accent_color AS accentColor, birth_date AS birthDate FROM app_settings WHERE user_id = ?');
  const updateSettings = sqlite.prepare('UPDATE app_settings SET appearance_mode = ?, accent_color = ?, birth_date = ? WHERE user_id = ?');
  const backupDailyEntries = sqlite.prepare('SELECT date, content, created_at AS createdAt, updated_at AS updatedAt FROM daily_entries WHERE user_id = ? ORDER BY date');
  const backupThoughtTypes = sqlite.prepare('SELECT id, name FROM thought_types WHERE user_id = ? ORDER BY id');
  const backupThoughts = sqlite.prepare('SELECT id, type_id AS typeId, title, content, created_at AS createdAt, updated_at AS updatedAt FROM thoughts WHERE user_id = ? ORDER BY id');
  const backupWishlistItems = sqlite.prepare('SELECT id, title, notes, timeframe, category, progress, starts_on AS startsOn, ends_on AS endsOn, completed_at AS completedAt, dropped_at AS droppedAt, created_at AS createdAt, updated_at AS updatedAt FROM wishlist_items WHERE user_id = ? ORDER BY id');
  const clearThoughts = sqlite.prepare('DELETE FROM thoughts WHERE user_id = ?');
  const clearWishlistItems = sqlite.prepare('DELETE FROM wishlist_items WHERE user_id = ?');
  const clearThoughtTypes = sqlite.prepare('DELETE FROM thought_types WHERE user_id = ?');
  const clearDailyEntries = sqlite.prepare('DELETE FROM daily_entries WHERE user_id = ?');
  const restoreWishlistItem = sqlite.prepare('INSERT INTO wishlist_items (user_id, title, notes, timeframe, category, progress, starts_on, ends_on, completed_at, dropped_at, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)');
  const replaceUserData = sqlite.transaction((userId, backup) => {
    clearThoughts.run(userId);
    clearWishlistItems.run(userId);
    clearThoughtTypes.run(userId);
    clearDailyEntries.run(userId);
    for (const item of backup.dailyEntries) saveEntry.run(userId, item.date, item.content, item.createdAt, item.updatedAt);
    const typeIds = new Map();
    for (const item of backup.thoughtTypes) typeIds.set(item.id, Number(createThoughtType.run(userId, item.name).lastInsertRowid));
    for (const item of backup.thoughts) createThought.run(userId, item.typeId === null ? null : typeIds.get(item.typeId), item.title, item.content, item.createdAt, item.updatedAt);
    for (const item of backup.wishlistItems) restoreWishlistItem.run(userId, item.title, item.notes, item.timeframe, item.category, item.progress, item.startsOn, item.endsOn, item.completedAt, item.droppedAt, item.createdAt, item.updatedAt);
    updateSettings.run(backup.settings.appearanceMode, backup.settings.accentColor, backup.settings.birthDate, userId);
  });

  return {
    beforeRestorePath,
    schemaVersion: () => 4,
    resolveUser(clerkUserId, now) {
      if (typeof clerkUserId !== 'string' || !clerkUserId.trim() || !(now instanceof Date) || Number.isNaN(now.valueOf())) throw invalid('Invalid user.');
      return resolveUser(clerkUserId, now);
    },
    getSettings(userId) {
      return getSettings.get(userId);
    },
    updateSettings(userId, settings) {
      const values = settingsInput(settings, getSettings.get(userId).birthDate);
      updateSettings.run(values.appearanceMode, values.accentColor, values.birthDate, userId);
      return getSettings.get(userId);
    },
    getDailyEntry(userId, date) {
      return entry(getEntry.get(userId, validDate(date)), date);
    },
    saveDailyEntry(userId, date, content, now) {
      validDate(date);
      if (typeof content !== 'string' || !(now instanceof Date) || Number.isNaN(now.valueOf())) throw invalid('Invalid entry');
      const timestamp = now.toISOString();
      saveEntry.run(userId, date, content, timestamp, timestamp);
      return entry(getEntry.get(userId, date), date);
    },
    hasJournalEntries(userId) {
      return Boolean(hasJournalEntries.get(userId).has_entries);
    },
    listJournalMonth(userId, month) {
      if (typeof month !== 'string' || !/^\d{4}-\d{2}$/.test(month)) throw invalid('Invalid month');
      validDate(`${month}-01`);
      const [year, numericMonth] = month.split('-').map(Number);
      const next = new Date(Date.UTC(year, numericMonth, 1)).toISOString().slice(0, 7);
      return monthEntries.all(userId, `${month}-01`, `${next}-01`).map(({ date }) => date);
    },
    getStreak(userId, today) {
      validDate(today);
      const yesterday = new Date(`${today}T00:00:00Z`);
      yesterday.setUTCDate(yesterday.getUTCDate() - 1);
      let expected = today;
      const dates = streakEntries.all(userId, today).map(({ date }) => date);
      if (dates[0] !== today) expected = yesterday.toISOString().slice(0, 10);
      let count = 0;
      for (const date of dates) {
        if (date !== expected) break;
        count += 1;
        const previous = new Date(`${expected}T00:00:00Z`);
        previous.setUTCDate(previous.getUTCDate() - 1);
        expected = previous.toISOString().slice(0, 10);
      }
      return count ? { count, endsOn: dates[0] === today ? today : yesterday.toISOString().slice(0, 10) } : { count: 0, endsOn: null };
    },
    getDashboard(userId, { month, today } = {}) {
      if (typeof month !== 'string' || !/^\d{4}-\d{2}$/.test(month)) throw invalid('Invalid month');
      validDate(`${month}-01`);
      validDate(today);
      const [year, numericMonth] = month.split('-').map(Number);
      const next = new Date(Date.UTC(year, numericMonth, 1)).toISOString().slice(0, 7);
      const monthDays = new Date(Date.UTC(year, numericMonth, 0)).getUTCDate();
      const elapsedDays = month < today.slice(0, 7) ? monthDays : month === today.slice(0, 7) ? Number(today.slice(-2)) : 0;
      const entries = dashboardEntries.all(userId, `${month}-01`, `${next}-01`).filter(({ content }) => content.trim());
      const daysWritten = entries.length;
      const elapsedDaysWritten = entries.filter(({ date }) => date <= today).length;
      const wordsWritten = entries.reduce((total, { content }) => total + content.trim().split(/\s+/u).length, 0);
      const summary = { active: 0, completed: 0, dropped: 0 };
      const items = dashboardWishlist.all(userId).map((row) => wishlist(row, today));
      for (const item of items) {
        if (['active', 'upcoming', 'overdue'].includes(item.state)) summary.active += 1;
        if (item.state === 'complete') summary.completed += 1;
        if (item.state === 'dropped') summary.dropped += 1;
      }
      return {
        month: { daysWritten, wordsWritten, elapsedDays, completionPercent: elapsedDays ? Math.round(elapsedDaysWritten / elapsedDays * 100) : 0 },
        streak: this.getStreak(userId, today),
        recentThoughts: recentThoughts.all(userId).map(thought),
        wishlist: summary,
        birthDate: getSettings.get(userId).birthDate
      };
    },
    listMemories(userId, { timeZone, cursor = null } = {}) {
      timeZone = memoryTimeZone(timeZone);
      const positions = decodeMemoryCursor(cursor, timeZone);
      const formatter = new Intl.DateTimeFormat('en', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' });
      const limit = memoriesPageSize + 1;
      const entries = (positions.journalBefore === null
        ? firstMemoryEntries.all(userId, limit)
        : nextMemoryEntries.all(userId, positions.journalBefore, limit))
        .map(({ date, content }) => ({ kind: 'journal', date, occurredOn: date, excerpt: memoryExcerpt(content), wordCount: content.trim().split(/\s+/u).length }));
      const thoughts = (positions.thoughtBefore === null
        ? firstMemoryThoughts.all(userId, limit)
        : nextMemoryThoughts.all(userId, positions.thoughtBefore.createdAt, positions.thoughtBefore.createdAt, positions.thoughtBefore.id, limit))
        .map((row) => ({ kind: 'thought', id: row.id, occurredOn: memoryDate(row.created_at, formatter), createdAt: row.created_at, title: row.title, typeName: row.type_name, excerpt: memoryExcerpt(row.content) }));
      const candidates = [...entries, ...thoughts].sort((left, right) =>
        right.occurredOn.localeCompare(left.occurredOn) ||
        (left.kind === right.kind ? (left.kind === 'thought' ? right.createdAt.localeCompare(left.createdAt) || right.id - left.id : 0) : left.kind === 'journal' ? -1 : 1));
      const items = candidates.slice(0, memoriesPageSize);
      const nextPositions = { ...positions };
      for (const item of items) {
        if (item.kind === 'journal') nextPositions.journalBefore = item.date;
        else nextPositions.thoughtBefore = { createdAt: item.createdAt, id: item.id };
      }
      return { items, nextCursor: candidates.length > items.length ? encodeMemoryCursor(timeZone, nextPositions) : null };
    },
    listThoughtTypes(userId) {
      return listThoughtTypes.all(userId);
    },
    createThoughtType(userId, name) {
      try {
        const result = createThoughtType.run(userId, thoughtTypeName(name));
        return getThoughtType.get(userId, result.lastInsertRowid);
      } catch (error) {
        if (error.code?.startsWith('SQLITE_CONSTRAINT_UNIQUE')) {
          const duplicate = invalid('A thought type with this name already exists.');
          duplicate.code = 'duplicate_type';
          throw duplicate;
        }
        throw error;
      }
    },
    renameThoughtType(userId, id, name) {
      try {
        if (!Number.isSafeInteger(id) || id < 1 || !renameThoughtType.run(thoughtTypeName(name), userId, id).changes) throw invalid('Thought type not found.');
      } catch (error) {
        if (error.code?.startsWith('SQLITE_CONSTRAINT_UNIQUE')) {
          const duplicate = invalid('A thought type with this name already exists.');
          duplicate.code = 'duplicate_type';
          throw duplicate;
        }
        throw error;
      }
      return getThoughtType.get(userId, id);
    },
    deleteThoughtType(userId, id) {
      if (!Number.isSafeInteger(id) || id < 1 || !deleteThoughtType.run(userId, id).changes) throw invalid('Thought type not found.');
    },
    createThought(userId, input) {
      const values = thoughtInput(userId, input, typeExists);
      const result = createThought.run(userId, values.typeId, values.title, values.content, values.timestamp, values.timestamp);
      return thought(getThought.get(userId, result.lastInsertRowid));
    },
    getThought(userId, id) {
      return Number.isSafeInteger(id) && id > 0 ? thought(getThought.get(userId, id)) : null;
    },
    updateThought(userId, id, input) {
      const values = thoughtInput(userId, input, typeExists);
      if (!Number.isSafeInteger(id) || id < 1 || !updateThought.run(values.typeId, values.title, values.content, values.timestamp, userId, id).changes) throw invalid('Thought not found.');
      return thought(getThought.get(userId, id));
    },
    deleteThought(userId, id) {
      if (!Number.isSafeInteger(id) || id < 1 || !deleteThought.run(userId, id).changes) throw invalid('Thought not found.');
    },
    searchThoughts(userId, { query = '', typeId = null } = {}) {
      if (typeof query !== 'string') throw invalid('Invalid search.');
      if (typeId !== null && (!Number.isSafeInteger(typeId) || typeId < 1 || !typeExists.get(userId, typeId))) throw invalid('Invalid thought type.');
      const pattern = likePattern(query);
      return (typeId === null ? searchThoughts.all(userId, pattern, pattern) : searchThoughtsByType.all(userId, typeId, pattern, pattern)).map(thought);
    },
    searchAll(userId, query, today) {
      validDate(today);
      if (typeof query !== 'string' || !(query = query.trim()) || query.length > 200) throw invalid('Invalid search.');
      const pattern = likePattern(query);
      return {
        journal: searchJournal.all(userId, pattern).map((row) => entry(row, row.date)),
        thoughts: searchAllThoughts.all(userId, pattern, pattern, pattern).map(thought),
        wishlist: searchWishlist.all(userId, pattern, pattern, pattern).map((row) => wishlist(row, today))
      };
    },
    createWishlistItem(userId, input) {
      const values = wishlistInput(input);
      const result = createWishlistItem.run(userId, values.title, values.notes, values.category, values.progress, values.startsOn, values.endsOn, values.completedAt, values.droppedAt, values.timestamp, values.timestamp);
      return wishlist(getWishlistItem.get(userId, result.lastInsertRowid), values.timestamp.slice(0, 10));
    },
    getWishlistItem(userId, id, today) {
      validDate(today);
      return Number.isSafeInteger(id) && id > 0 ? wishlist(getWishlistItem.get(userId, id), today) : null;
    },
    updateWishlistItem(userId, id, input) {
      const values = wishlistInput(input);
      if (!Number.isSafeInteger(id) || id < 1 || !updateWishlistItem.run(values.title, values.notes, values.category, values.progress, values.startsOn, values.endsOn, values.completedAt, values.droppedAt, values.timestamp, userId, id).changes) throw invalid('Wishlist item not found.');
      return wishlist(getWishlistItem.get(userId, id), values.timestamp.slice(0, 10));
    },
    deleteWishlistItem(userId, id) {
      if (!Number.isSafeInteger(id) || id < 1 || !deleteWishlistItem.run(userId, id).changes) throw invalid('Wishlist item not found.');
    },
    listWishlistItems(userId, { today } = {}) {
      validDate(today);
      return listWishlistItems.all(userId).map((row) => wishlist(row, today));
    },
    exportBackup(userId, now) {
      if (!(now instanceof Date) || Number.isNaN(now.valueOf())) throw invalid('Invalid export date.');
      return {
        schemaVersion: 4,
        exportedAt: now.toISOString(),
        settings: getSettings.get(userId),
        dailyEntries: backupDailyEntries.all(userId),
        thoughtTypes: backupThoughtTypes.all(userId),
        thoughts: backupThoughts.all(userId),
        wishlistItems: backupWishlistItems.all(userId)
      };
    },
    async restoreBackup(userId, backup) {
      const validated = validateBackup(backup);
      await rm(beforeRestorePath, { force: true });
      await sqlite.backup(beforeRestorePath);
      replaceUserData(userId, validated);
      return Object.fromEntries(['dailyEntries', 'thoughtTypes', 'thoughts', 'wishlistItems'].map((key) => [key, validated[key].length]));
    },
    close() {
      sqlite.close();
    }
  };
}
