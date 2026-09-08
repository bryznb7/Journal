import Database from 'better-sqlite3';
import { rm } from 'node:fs/promises';

const maxTextLength = 2 * 1024 * 1024;
const defaultSettings = { appearanceMode: 'system', accentColor: 'green', birthDate: null };
const appearanceModes = new Set(['light', 'dark', 'system']);
const accentColors = new Set(['green', 'blue', 'plum', 'terracotta', 'gold']);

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
  if (!exactKeys(backup, legacy ? ['schemaVersion', 'exportedAt', ...arrays] : ['schemaVersion', 'exportedAt', 'settings', ...arrays]) || ![1, 2, 3].includes(backup.schemaVersion)) throw backupInvalid('Unsupported backup schema.');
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
  const hasBirthDate = version === 3;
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

function likePattern(query) {
  return `%${query.toLowerCase().replace(/[\\%_]/g, '\\$&')}%`;
}

function thoughtTypeName(name) {
  if (typeof name !== 'string') throw invalid('Invalid thought type.');
  const trimmed = name.trim();
  if (!trimmed || trimmed.length > 50) throw invalid('Invalid thought type.');
  return trimmed;
}

function thoughtInput(input, typeExists) {
  if (!input || typeof input !== 'object' || typeof input.content !== 'string' || !(input.now instanceof Date) || Number.isNaN(input.now.valueOf())) {
    throw invalid('Invalid thought.');
  }
  if (input.title !== null && input.title !== undefined && (typeof input.title !== 'string' || input.title.length > 200)) throw invalid('Invalid title.');
  if (input.typeId !== null && (!Number.isSafeInteger(input.typeId) || input.typeId < 1 || !typeExists.get(input.typeId))) throw invalid('Invalid thought type.');
  return { typeId: input.typeId ?? null, title: input.title || null, content: input.content, timestamp: input.now.toISOString() };
}

function thought(row) {
  return row && {
    id: row.id,
    typeId: row.type_id,
    typeName: row.type_name ?? 'Uncategorized',
    title: row.title,
    content: row.content,
    createdAt: row.created_at,
    updatedAt: row.updated_at
  };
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
  return row && {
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
  };
}

export function openJournalDb({ filePath, beforeRestorePath }) {
  const sqlite = new Database(filePath);
  sqlite.pragma('foreign_keys = ON');
  const version = sqlite.pragma('user_version', { simple: true });
  if (version > 3) throw new Error('Unsupported database schema version.');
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
  const createVersion3Schema = () => sqlite.exec(`
    CREATE TABLE daily_entries (date TEXT PRIMARY KEY, content TEXT NOT NULL DEFAULT '', created_at TEXT NOT NULL, updated_at TEXT NOT NULL);
    CREATE TABLE thought_types (id INTEGER PRIMARY KEY, name TEXT NOT NULL COLLATE NOCASE UNIQUE CHECK(length(trim(name)) BETWEEN 1 AND 50));
    CREATE TABLE thoughts (id INTEGER PRIMARY KEY, type_id INTEGER REFERENCES thought_types(id) ON DELETE SET NULL, title TEXT CHECK(title IS NULL OR length(title) <= 200), content TEXT NOT NULL, created_at TEXT NOT NULL, updated_at TEXT NOT NULL);
    CREATE INDEX thoughts_type_updated ON thoughts(type_id, updated_at DESC);
    CREATE TABLE wishlist_items (id INTEGER PRIMARY KEY, title TEXT NOT NULL CHECK(length(trim(title)) BETWEEN 1 AND 200), notes TEXT NOT NULL DEFAULT '', timeframe TEXT NOT NULL CHECK(timeframe IN ('day', 'week', 'year', 'custom')), starts_on TEXT NOT NULL, ends_on TEXT NOT NULL CHECK(ends_on >= starts_on), completed_at TEXT, category TEXT NOT NULL DEFAULT 'Uncategorized', progress INTEGER NOT NULL DEFAULT 0 CHECK(progress BETWEEN 0 AND 100), dropped_at TEXT, created_at TEXT NOT NULL, updated_at TEXT NOT NULL);
    CREATE TABLE app_settings (id INTEGER PRIMARY KEY CHECK(id = 1), appearance_mode TEXT NOT NULL CHECK(appearance_mode IN ('light', 'dark', 'system')), accent_color TEXT NOT NULL CHECK(accent_color IN ('green', 'blue', 'plum', 'terracotta', 'gold')), birth_date TEXT);
    INSERT INTO app_settings (id, appearance_mode, accent_color, birth_date) VALUES (1, 'system', 'green', NULL);
  `);
  sqlite.transaction(() => {
    if (version === 0 && !hasTables) {
      createVersion3Schema();
      sqlite.pragma('user_version = 3');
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
  })();
  const getEntry = sqlite.prepare('SELECT date, content, created_at, updated_at FROM daily_entries WHERE date = ?');
  const saveEntry = sqlite.prepare(`
    INSERT INTO daily_entries (date, content, created_at, updated_at) VALUES (?, ?, ?, ?)
    ON CONFLICT(date) DO UPDATE SET content = excluded.content, updated_at = excluded.updated_at
  `);
  const monthEntries = sqlite.prepare("SELECT date FROM daily_entries WHERE date >= ? AND date < ? AND trim(content) <> '' ORDER BY date");
  const dashboardEntries = sqlite.prepare('SELECT date, content FROM daily_entries WHERE date >= ? AND date < ?');
  const streakEntries = sqlite.prepare("SELECT date FROM daily_entries WHERE date <= ? AND trim(content) <> '' ORDER BY date DESC");
  const listThoughtTypes = sqlite.prepare('SELECT id, name FROM thought_types ORDER BY name COLLATE NOCASE, id');
  const typeExists = sqlite.prepare('SELECT 1 FROM thought_types WHERE id = ?');
  const getThoughtType = sqlite.prepare('SELECT id, name FROM thought_types WHERE id = ?');
  const createThoughtType = sqlite.prepare('INSERT INTO thought_types (name) VALUES (?)');
  const renameThoughtType = sqlite.prepare('UPDATE thought_types SET name = ? WHERE id = ?');
  const deleteThoughtType = sqlite.prepare('DELETE FROM thought_types WHERE id = ?');
  const getThought = sqlite.prepare(`
    SELECT thoughts.id, thoughts.type_id, thought_types.name AS type_name, thoughts.title, thoughts.content, thoughts.created_at, thoughts.updated_at
    FROM thoughts LEFT JOIN thought_types ON thought_types.id = thoughts.type_id WHERE thoughts.id = ?
  `);
  const createThought = sqlite.prepare('INSERT INTO thoughts (type_id, title, content, created_at, updated_at) VALUES (?, ?, ?, ?, ?)');
  const updateThought = sqlite.prepare('UPDATE thoughts SET type_id = ?, title = ?, content = ?, updated_at = ? WHERE id = ?');
  const deleteThought = sqlite.prepare('DELETE FROM thoughts WHERE id = ?');
  const searchThoughts = sqlite.prepare(`
    SELECT thoughts.id, thoughts.type_id, thought_types.name AS type_name, thoughts.title, thoughts.content, thoughts.created_at, thoughts.updated_at
    FROM thoughts LEFT JOIN thought_types ON thought_types.id = thoughts.type_id
    WHERE (lower(coalesce(thoughts.title, '')) LIKE ? ESCAPE '\\' OR lower(thoughts.content) LIKE ? ESCAPE '\\')
    ORDER BY thoughts.updated_at DESC, thoughts.id DESC
  `);
  const searchThoughtsByType = sqlite.prepare(`
    SELECT thoughts.id, thoughts.type_id, thought_types.name AS type_name, thoughts.title, thoughts.content, thoughts.created_at, thoughts.updated_at
    FROM thoughts LEFT JOIN thought_types ON thought_types.id = thoughts.type_id
    WHERE thoughts.type_id = ? AND (lower(coalesce(thoughts.title, '')) LIKE ? ESCAPE '\\' OR lower(thoughts.content) LIKE ? ESCAPE '\\')
    ORDER BY thoughts.updated_at DESC, thoughts.id DESC
  `);
  const recentThoughts = sqlite.prepare(`
    SELECT thoughts.id, thoughts.type_id, thought_types.name AS type_name, thoughts.title, thoughts.content, thoughts.created_at, thoughts.updated_at
    FROM thoughts LEFT JOIN thought_types ON thought_types.id = thoughts.type_id
    ORDER BY thoughts.updated_at DESC, thoughts.id DESC LIMIT 3
  `);
  const searchJournal = sqlite.prepare(`
    SELECT date, content, created_at, updated_at FROM daily_entries
    WHERE lower(content) LIKE ? ESCAPE '\\'
    ORDER BY updated_at DESC, date DESC LIMIT 10
  `);
  const searchAllThoughts = sqlite.prepare(`
    SELECT thoughts.id, thoughts.type_id, thought_types.name AS type_name, thoughts.title, thoughts.content, thoughts.created_at, thoughts.updated_at
    FROM thoughts LEFT JOIN thought_types ON thought_types.id = thoughts.type_id
    WHERE lower(coalesce(thoughts.title, '')) LIKE ? ESCAPE '\\' OR lower(thoughts.content) LIKE ? ESCAPE '\\' OR lower(coalesce(thought_types.name, '')) LIKE ? ESCAPE '\\'
    ORDER BY thoughts.updated_at DESC, thoughts.id DESC LIMIT 10
  `);
  const getWishlistItem = sqlite.prepare('SELECT id, title, notes, category, progress, starts_on, ends_on, completed_at, dropped_at, created_at, updated_at FROM wishlist_items WHERE id = ?');
  const createWishlistItem = sqlite.prepare("INSERT INTO wishlist_items (title, notes, category, progress, timeframe, starts_on, ends_on, completed_at, dropped_at, created_at, updated_at) VALUES (?, ?, ?, ?, 'custom', ?, ?, ?, ?, ?, ?)");
  const updateWishlistItem = sqlite.prepare("UPDATE wishlist_items SET title = ?, notes = ?, category = ?, progress = ?, timeframe = 'custom', starts_on = ?, ends_on = ?, completed_at = ?, dropped_at = ?, updated_at = ? WHERE id = ?");
  const deleteWishlistItem = sqlite.prepare('DELETE FROM wishlist_items WHERE id = ?');
  const listWishlistItems = sqlite.prepare('SELECT id, title, notes, category, progress, starts_on, ends_on, completed_at, dropped_at, created_at, updated_at FROM wishlist_items ORDER BY starts_on, ends_on, id');
  const dashboardWishlist = sqlite.prepare('SELECT id, title, notes, category, progress, starts_on, ends_on, completed_at, dropped_at, created_at, updated_at FROM wishlist_items');
  const searchWishlist = sqlite.prepare(`
    SELECT id, title, notes, category, progress, starts_on, ends_on, completed_at, dropped_at, created_at, updated_at FROM wishlist_items
    WHERE lower(title) LIKE ? ESCAPE '\\' OR lower(notes) LIKE ? ESCAPE '\\' OR lower(category) LIKE ? ESCAPE '\\'
    ORDER BY updated_at DESC, id DESC LIMIT 10
  `);
  const getSettings = sqlite.prepare('SELECT appearance_mode AS appearanceMode, accent_color AS accentColor, birth_date AS birthDate FROM app_settings WHERE id = 1');
  const updateSettings = sqlite.prepare('UPDATE app_settings SET appearance_mode = ?, accent_color = ?, birth_date = ? WHERE id = 1');
  const backupDailyEntries = sqlite.prepare('SELECT date, content, created_at AS createdAt, updated_at AS updatedAt FROM daily_entries ORDER BY date');
  const backupThoughtTypes = sqlite.prepare('SELECT id, name FROM thought_types ORDER BY id');
  const backupThoughts = sqlite.prepare('SELECT id, type_id AS typeId, title, content, created_at AS createdAt, updated_at AS updatedAt FROM thoughts ORDER BY id');
  const backupWishlistItems = sqlite.prepare('SELECT id, title, notes, timeframe, category, progress, starts_on AS startsOn, ends_on AS endsOn, completed_at AS completedAt, dropped_at AS droppedAt, created_at AS createdAt, updated_at AS updatedAt FROM wishlist_items ORDER BY id');
  const clearThoughts = sqlite.prepare('DELETE FROM thoughts');
  const clearWishlistItems = sqlite.prepare('DELETE FROM wishlist_items');
  const clearThoughtTypes = sqlite.prepare('DELETE FROM thought_types');
  const clearDailyEntries = sqlite.prepare('DELETE FROM daily_entries');
  const restoreDailyEntry = sqlite.prepare('INSERT INTO daily_entries (date, content, created_at, updated_at) VALUES (?, ?, ?, ?)');
  const restoreThoughtType = sqlite.prepare('INSERT INTO thought_types (id, name) VALUES (?, ?)');
  const restoreThought = sqlite.prepare('INSERT INTO thoughts (id, type_id, title, content, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)');
  const restoreWishlistItem = sqlite.prepare('INSERT INTO wishlist_items (id, title, notes, timeframe, category, progress, starts_on, ends_on, completed_at, dropped_at, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)');
  const replaceAll = sqlite.transaction((backup) => {
    clearThoughts.run();
    clearWishlistItems.run();
    clearThoughtTypes.run();
    clearDailyEntries.run();
    for (const item of backup.dailyEntries) restoreDailyEntry.run(item.date, item.content, item.createdAt, item.updatedAt);
    for (const item of backup.thoughtTypes) restoreThoughtType.run(item.id, item.name);
    for (const item of backup.thoughts) restoreThought.run(item.id, item.typeId, item.title, item.content, item.createdAt, item.updatedAt);
    for (const item of backup.wishlistItems) restoreWishlistItem.run(item.id, item.title, item.notes, item.timeframe, item.category, item.progress, item.startsOn, item.endsOn, item.completedAt, item.droppedAt, item.createdAt, item.updatedAt);
    updateSettings.run(backup.settings.appearanceMode, backup.settings.accentColor, backup.settings.birthDate);
  });

  return {
    beforeRestorePath,
    schemaVersion: () => 3,
    getSettings() {
      return getSettings.get();
    },
    updateSettings(settings) {
      const values = settingsInput(settings, getSettings.get().birthDate);
      updateSettings.run(values.appearanceMode, values.accentColor, values.birthDate);
      return getSettings.get();
    },
    getDailyEntry(date) {
      return entry(getEntry.get(validDate(date)), date);
    },
    saveDailyEntry(date, content, now) {
      validDate(date);
      if (typeof content !== 'string' || !(now instanceof Date) || Number.isNaN(now.valueOf())) throw invalid('Invalid entry');
      const timestamp = now.toISOString();
      saveEntry.run(date, content, timestamp, timestamp);
      return entry(getEntry.get(date), date);
    },
    listJournalMonth(month) {
      if (typeof month !== 'string' || !/^\d{4}-\d{2}$/.test(month)) throw invalid('Invalid month');
      validDate(`${month}-01`);
      const [year, numericMonth] = month.split('-').map(Number);
      const next = new Date(Date.UTC(year, numericMonth, 1)).toISOString().slice(0, 7);
      return monthEntries.all(`${month}-01`, `${next}-01`).map(({ date }) => date);
    },
    getStreak(today) {
      validDate(today);
      const yesterday = new Date(`${today}T00:00:00Z`);
      yesterday.setUTCDate(yesterday.getUTCDate() - 1);
      let expected = today;
      const dates = streakEntries.all(today).map(({ date }) => date);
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
    getDashboard({ month, today } = {}) {
      if (typeof month !== 'string' || !/^\d{4}-\d{2}$/.test(month)) throw invalid('Invalid month');
      validDate(`${month}-01`);
      validDate(today);
      const [year, numericMonth] = month.split('-').map(Number);
      const next = new Date(Date.UTC(year, numericMonth, 1)).toISOString().slice(0, 7);
      const monthDays = new Date(Date.UTC(year, numericMonth, 0)).getUTCDate();
      const elapsedDays = month < today.slice(0, 7) ? monthDays : month === today.slice(0, 7) ? Number(today.slice(-2)) : 0;
      const entries = dashboardEntries.all(`${month}-01`, `${next}-01`).filter(({ content }) => content.trim());
      const daysWritten = entries.length;
      const elapsedDaysWritten = entries.filter(({ date }) => date <= today).length;
      const wordsWritten = entries.reduce((total, { content }) => total + content.trim().split(/\s+/u).length, 0);
      const summary = { active: 0, completed: 0, dropped: 0 };
      const items = dashboardWishlist.all().map((row) => wishlist(row, today));
      for (const item of items) {
        if (['active', 'upcoming', 'overdue'].includes(item.state)) summary.active += 1;
        if (item.state === 'complete') summary.completed += 1;
        if (item.state === 'dropped') summary.dropped += 1;
      }
      return {
        month: { daysWritten, wordsWritten, elapsedDays, completionPercent: elapsedDays ? Math.round(elapsedDaysWritten / elapsedDays * 100) : 0 },
        streak: this.getStreak(today),
        recentThoughts: recentThoughts.all().map(thought),
        wishlist: summary,
        birthDate: getSettings.get().birthDate
      };
    },
    listThoughtTypes() {
      return listThoughtTypes.all();
    },
    createThoughtType(name) {
      try {
        const result = createThoughtType.run(thoughtTypeName(name));
        return getThoughtType.get(result.lastInsertRowid);
      } catch (error) {
        if (error.code?.startsWith('SQLITE_CONSTRAINT_UNIQUE')) {
          const duplicate = invalid('A thought type with this name already exists.');
          duplicate.code = 'duplicate_type';
          throw duplicate;
        }
        throw error;
      }
    },
    renameThoughtType(id, name) {
      try {
        if (!Number.isSafeInteger(id) || id < 1 || !renameThoughtType.run(thoughtTypeName(name), id).changes) throw invalid('Thought type not found.');
      } catch (error) {
        if (error.code?.startsWith('SQLITE_CONSTRAINT_UNIQUE')) {
          const duplicate = invalid('A thought type with this name already exists.');
          duplicate.code = 'duplicate_type';
          throw duplicate;
        }
        throw error;
      }
      return getThoughtType.get(id);
    },
    deleteThoughtType(id) {
      if (!Number.isSafeInteger(id) || id < 1 || !deleteThoughtType.run(id).changes) throw invalid('Thought type not found.');
    },
    createThought(input) {
      const values = thoughtInput(input, typeExists);
      const result = createThought.run(values.typeId, values.title, values.content, values.timestamp, values.timestamp);
      return thought(getThought.get(result.lastInsertRowid));
    },
    getThought(id) {
      return Number.isSafeInteger(id) && id > 0 ? thought(getThought.get(id)) : null;
    },
    updateThought(id, input) {
      const values = thoughtInput(input, typeExists);
      if (!Number.isSafeInteger(id) || id < 1 || !updateThought.run(values.typeId, values.title, values.content, values.timestamp, id).changes) throw invalid('Thought not found.');
      return thought(getThought.get(id));
    },
    deleteThought(id) {
      if (!Number.isSafeInteger(id) || id < 1 || !deleteThought.run(id).changes) throw invalid('Thought not found.');
    },
    searchThoughts({ query = '', typeId = null } = {}) {
      if (typeof query !== 'string') throw invalid('Invalid search.');
      if (typeId !== null && (!Number.isSafeInteger(typeId) || typeId < 1 || !typeExists.get(typeId))) throw invalid('Invalid thought type.');
      const pattern = likePattern(query);
      return (typeId === null ? searchThoughts.all(pattern, pattern) : searchThoughtsByType.all(typeId, pattern, pattern)).map(thought);
    },
    searchAll(query, today) {
      validDate(today);
      if (typeof query !== 'string' || !(query = query.trim()) || query.length > 200) throw invalid('Invalid search.');
      const pattern = likePattern(query);
      return {
        journal: searchJournal.all(pattern).map((row) => entry(row, row.date)),
        thoughts: searchAllThoughts.all(pattern, pattern, pattern).map(thought),
        wishlist: searchWishlist.all(pattern, pattern, pattern).map((row) => wishlist(row, today))
      };
    },
    createWishlistItem(input) {
      const values = wishlistInput(input);
      const result = createWishlistItem.run(values.title, values.notes, values.category, values.progress, values.startsOn, values.endsOn, values.completedAt, values.droppedAt, values.timestamp, values.timestamp);
      return wishlist(getWishlistItem.get(result.lastInsertRowid), values.timestamp.slice(0, 10));
    },
    getWishlistItem(id, today) {
      validDate(today);
      return Number.isSafeInteger(id) && id > 0 ? wishlist(getWishlistItem.get(id), today) : null;
    },
    updateWishlistItem(id, input) {
      const values = wishlistInput(input);
      if (!Number.isSafeInteger(id) || id < 1 || !updateWishlistItem.run(values.title, values.notes, values.category, values.progress, values.startsOn, values.endsOn, values.completedAt, values.droppedAt, values.timestamp, id).changes) throw invalid('Wishlist item not found.');
      return wishlist(getWishlistItem.get(id), values.timestamp.slice(0, 10));
    },
    deleteWishlistItem(id) {
      if (!Number.isSafeInteger(id) || id < 1 || !deleteWishlistItem.run(id).changes) throw invalid('Wishlist item not found.');
    },
    listWishlistItems({ today } = {}) {
      validDate(today);
      return listWishlistItems.all().map((row) => wishlist(row, today));
    },
    exportBackup(now) {
      if (!(now instanceof Date) || Number.isNaN(now.valueOf())) throw invalid('Invalid export date.');
      return {
        schemaVersion: 3,
        exportedAt: now.toISOString(),
        settings: getSettings.get(),
        dailyEntries: backupDailyEntries.all(),
        thoughtTypes: backupThoughtTypes.all(),
        thoughts: backupThoughts.all(),
        wishlistItems: backupWishlistItems.all()
      };
    },
    async restoreBackup(backup) {
      const validated = validateBackup(backup);
      await rm(beforeRestorePath, { force: true });
      await sqlite.backup(beforeRestorePath);
      replaceAll(validated);
      return Object.fromEntries(['dailyEntries', 'thoughtTypes', 'thoughts', 'wishlistItems'].map((key) => [key, validated[key].length]));
    },
    close() {
      sqlite.close();
    }
  };
}
