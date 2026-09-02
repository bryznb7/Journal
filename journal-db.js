import Database from 'better-sqlite3';
import { rm } from 'node:fs/promises';

const maxTextLength = 2 * 1024 * 1024;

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
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/.test(value)) throw backupInvalid('Backup contains an invalid timestamp.');
  const date = new Date(value);
  if (Number.isNaN(date.valueOf()) || date.toISOString() !== value) throw backupInvalid('Backup contains an invalid timestamp.');
  return value;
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
  if (!exactKeys(backup, ['schemaVersion', 'exportedAt', ...arrays]) || backup.schemaVersion !== 1) throw backupInvalid('Unsupported backup schema.');
  backupTimestamp(backup.exportedAt);
  if (arrays.some((key) => !Array.isArray(backup[key]))) throw backupInvalid('Backup contains invalid data arrays.');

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
    if (!exactKeys(item, ['id', 'title', 'notes', 'timeframe', 'startsOn', 'endsOn', 'completedAt', 'createdAt', 'updatedAt'])) throw backupInvalid('Backup contains an invalid wishlist item.');
    const id = backupId(item.id);
    const title = backupText(item.title, 200);
    const notes = backupText(item.notes);
    const startsOn = backupDate(item.startsOn);
    const endsOn = backupDate(item.endsOn);
    if (!title.trim() || wishlistIds.has(id) || !['day', 'week', 'year', 'custom'].includes(item.timeframe) || endsOn < startsOn || (item.timeframe !== 'custom' && endsOn !== presetEndDate(item.timeframe, startsOn))) throw backupInvalid('Backup contains an invalid wishlist item.');
    if (item.completedAt !== null) backupTimestamp(item.completedAt);
    wishlistIds.add(id);
    return { id, title, notes, timeframe: item.timeframe, startsOn, endsOn, completedAt: item.completedAt, createdAt: backupTimestamp(item.createdAt), updatedAt: backupTimestamp(item.updatedAt) };
  });
  return { dailyEntries, thoughtTypes, thoughts, wishlistItems };
}

function validDate(value) {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) throw new Error('Invalid date');
  const date = new Date(`${value}T00:00:00Z`);
  if (Number.isNaN(date.valueOf()) || date.toISOString().slice(0, 10) !== value) throw new Error('Invalid date');
  return value;
}

function addDays(dateString, days) {
  const date = new Date(`${dateString}T00:00:00Z`);
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString().slice(0, 10);
}

export function presetEndDate(timeframe, startsOn) {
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
  return new Error(message);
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
  if (!['day', 'week', 'year', 'custom'].includes(input.timeframe)) throw invalid('Invalid wishlist timeframe.');
  const startsOn = validDate(input.startsOn);
  let endsOn;
  if (input.timeframe === 'custom') {
    try { endsOn = validDate(input.endsOn); } catch { throw invalid('Invalid date range.'); }
    if (endsOn < startsOn) {
      const error = invalid('Invalid date range.');
      error.code = 'invalid_date_range';
      throw error;
    }
  } else {
    endsOn = presetEndDate(input.timeframe, startsOn);
  }
  if (input.completedAt !== null && input.completedAt !== undefined && (typeof input.completedAt !== 'string' || Number.isNaN(new Date(input.completedAt).valueOf()))) {
    throw invalid('Invalid completion date.');
  }
  return { title, notes: input.notes, timeframe: input.timeframe, startsOn, endsOn, completedAt: input.completedAt ?? null, timestamp: input.now.toISOString() };
}

function wishlist(row, today) {
  return row && {
    id: row.id,
    title: row.title,
    notes: row.notes,
    timeframe: row.timeframe,
    startsOn: row.starts_on,
    endsOn: row.ends_on,
    completedAt: row.completed_at,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    state: wishlistState({ startsOn: row.starts_on, endsOn: row.ends_on, completedAt: row.completed_at }, today)
  };
}

export function openJournalDb({ filePath, beforeRestorePath }) {
  const sqlite = new Database(filePath);
  sqlite.pragma('foreign_keys = ON');
  sqlite.pragma('user_version = 1');
  sqlite.exec(`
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
    CREATE INDEX IF NOT EXISTS wishlist_timeframe_dates ON wishlist_items(timeframe, starts_on, ends_on);
  `);
  const getEntry = sqlite.prepare('SELECT date, content, created_at, updated_at FROM daily_entries WHERE date = ?');
  const saveEntry = sqlite.prepare(`
    INSERT INTO daily_entries (date, content, created_at, updated_at) VALUES (?, ?, ?, ?)
    ON CONFLICT(date) DO UPDATE SET content = excluded.content, updated_at = excluded.updated_at
  `);
  const monthEntries = sqlite.prepare("SELECT date FROM daily_entries WHERE date >= ? AND date < ? AND trim(content) <> '' ORDER BY date");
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
  const getWishlistItem = sqlite.prepare('SELECT id, title, notes, timeframe, starts_on, ends_on, completed_at, created_at, updated_at FROM wishlist_items WHERE id = ?');
  const createWishlistItem = sqlite.prepare('INSERT INTO wishlist_items (title, notes, timeframe, starts_on, ends_on, completed_at, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)');
  const updateWishlistItem = sqlite.prepare('UPDATE wishlist_items SET title = ?, notes = ?, timeframe = ?, starts_on = ?, ends_on = ?, completed_at = ?, updated_at = ? WHERE id = ?');
  const deleteWishlistItem = sqlite.prepare('DELETE FROM wishlist_items WHERE id = ?');
  const listWishlistItems = sqlite.prepare('SELECT id, title, notes, timeframe, starts_on, ends_on, completed_at, created_at, updated_at FROM wishlist_items WHERE timeframe = ? ORDER BY starts_on, ends_on, id');
  const backupDailyEntries = sqlite.prepare('SELECT date, content, created_at AS createdAt, updated_at AS updatedAt FROM daily_entries ORDER BY date');
  const backupThoughtTypes = sqlite.prepare('SELECT id, name FROM thought_types ORDER BY id');
  const backupThoughts = sqlite.prepare('SELECT id, type_id AS typeId, title, content, created_at AS createdAt, updated_at AS updatedAt FROM thoughts ORDER BY id');
  const backupWishlistItems = sqlite.prepare('SELECT id, title, notes, timeframe, starts_on AS startsOn, ends_on AS endsOn, completed_at AS completedAt, created_at AS createdAt, updated_at AS updatedAt FROM wishlist_items ORDER BY id');
  const clearThoughts = sqlite.prepare('DELETE FROM thoughts');
  const clearWishlistItems = sqlite.prepare('DELETE FROM wishlist_items');
  const clearThoughtTypes = sqlite.prepare('DELETE FROM thought_types');
  const clearDailyEntries = sqlite.prepare('DELETE FROM daily_entries');
  const restoreDailyEntry = sqlite.prepare('INSERT INTO daily_entries (date, content, created_at, updated_at) VALUES (?, ?, ?, ?)');
  const restoreThoughtType = sqlite.prepare('INSERT INTO thought_types (id, name) VALUES (?, ?)');
  const restoreThought = sqlite.prepare('INSERT INTO thoughts (id, type_id, title, content, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)');
  const restoreWishlistItem = sqlite.prepare('INSERT INTO wishlist_items (id, title, notes, timeframe, starts_on, ends_on, completed_at, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)');
  const replaceAll = sqlite.transaction((backup) => {
    clearThoughts.run();
    clearWishlistItems.run();
    clearThoughtTypes.run();
    clearDailyEntries.run();
    for (const item of backup.dailyEntries) restoreDailyEntry.run(item.date, item.content, item.createdAt, item.updatedAt);
    for (const item of backup.thoughtTypes) restoreThoughtType.run(item.id, item.name);
    for (const item of backup.thoughts) restoreThought.run(item.id, item.typeId, item.title, item.content, item.createdAt, item.updatedAt);
    for (const item of backup.wishlistItems) restoreWishlistItem.run(item.id, item.title, item.notes, item.timeframe, item.startsOn, item.endsOn, item.completedAt, item.createdAt, item.updatedAt);
  });

  return {
    beforeRestorePath,
    getDailyEntry(date) {
      return entry(getEntry.get(validDate(date)), date);
    },
    saveDailyEntry(date, content, now) {
      validDate(date);
      if (typeof content !== 'string' || !(now instanceof Date) || Number.isNaN(now.valueOf())) throw new Error('Invalid entry');
      const timestamp = now.toISOString();
      saveEntry.run(date, content, timestamp, timestamp);
      return entry(getEntry.get(date), date);
    },
    listJournalMonth(month) {
      if (typeof month !== 'string' || !/^\d{4}-\d{2}$/.test(month)) throw new Error('Invalid month');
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
      const pattern = `%${query.toLowerCase().replace(/\\/g, '\\\\').replace(/%/g, '\\%').replace(/_/g, '\\_')}%`;
      return (typeId === null ? searchThoughts.all(pattern, pattern) : searchThoughtsByType.all(typeId, pattern, pattern)).map(thought);
    },
    createWishlistItem(input) {
      const values = wishlistInput(input);
      const result = createWishlistItem.run(values.title, values.notes, values.timeframe, values.startsOn, values.endsOn, values.completedAt, values.timestamp, values.timestamp);
      return wishlist(getWishlistItem.get(result.lastInsertRowid), values.timestamp.slice(0, 10));
    },
    getWishlistItem(id, today) {
      validDate(today);
      return Number.isSafeInteger(id) && id > 0 ? wishlist(getWishlistItem.get(id), today) : null;
    },
    updateWishlistItem(id, input) {
      const values = wishlistInput(input);
      if (!Number.isSafeInteger(id) || id < 1 || !updateWishlistItem.run(values.title, values.notes, values.timeframe, values.startsOn, values.endsOn, values.completedAt, values.timestamp, id).changes) throw invalid('Wishlist item not found.');
      return wishlist(getWishlistItem.get(id), values.timestamp.slice(0, 10));
    },
    deleteWishlistItem(id) {
      if (!Number.isSafeInteger(id) || id < 1 || !deleteWishlistItem.run(id).changes) throw invalid('Wishlist item not found.');
    },
    listWishlistItems({ timeframe, today } = {}) {
      if (!['day', 'week', 'year', 'custom'].includes(timeframe)) throw invalid('Invalid wishlist timeframe.');
      validDate(today);
      return listWishlistItems.all(timeframe).map((row) => wishlist(row, today));
    },
    exportBackup(now) {
      if (!(now instanceof Date) || Number.isNaN(now.valueOf())) throw invalid('Invalid export date.');
      return {
        schemaVersion: 1,
        exportedAt: now.toISOString(),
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
