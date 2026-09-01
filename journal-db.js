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
  `);
  const getEntry = sqlite.prepare('SELECT date, content, created_at, updated_at FROM daily_entries WHERE date = ?');
  const saveEntry = sqlite.prepare(`
    INSERT INTO daily_entries (date, content, created_at, updated_at) VALUES (?, ?, ?, ?)
    ON CONFLICT(date) DO UPDATE SET content = excluded.content, updated_at = excluded.updated_at
  `);
  const monthEntries = sqlite.prepare("SELECT date FROM daily_entries WHERE date >= ? AND date < ? AND trim(content) <> '' ORDER BY date");
  const streakEntries = sqlite.prepare("SELECT date FROM daily_entries WHERE date <= ? AND trim(content) <> '' ORDER BY date DESC");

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
    close() {
      sqlite.close();
    }
  };
}
