import Database from 'better-sqlite3';

export function openJournalDb({ filePath, beforeRestorePath }) {
  const sqlite = new Database(filePath);
  sqlite.pragma('foreign_keys = ON');
  sqlite.pragma('user_version = 1');
  return {
    beforeRestorePath,
    close() {
      sqlite.close();
    }
  };
}
