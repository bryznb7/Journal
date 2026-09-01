import Database from 'better-sqlite3';

function validDate(value) {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) throw new Error('Invalid date');
  const date = new Date(`${value}T00:00:00Z`);
  if (Number.isNaN(date.valueOf()) || date.toISOString().slice(0, 10) !== value) throw new Error('Invalid date');
  return value;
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
    close() {
      sqlite.close();
    }
  };
}
