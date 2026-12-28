const TABLES = `
  CREATE TABLE IF NOT EXISTS stories (
    id INTEGER PRIMARY KEY, title TEXT NOT NULL, summary TEXT NOT NULL, tokens TEXT NOT NULL,
    published INTEGER NOT NULL, arrived INTEGER NOT NULL);
  CREATE INDEX IF NOT EXISTS stories_arrived ON stories (arrived);
  CREATE TABLE IF NOT EXISTS story_subjects (
    story_id INTEGER NOT NULL REFERENCES stories ON DELETE CASCADE, subject TEXT NOT NULL, PRIMARY KEY (story_id, subject));
  CREATE TABLE IF NOT EXISTS articles (
    url TEXT PRIMARY KEY, story_id INTEGER NOT NULL REFERENCES stories ON DELETE CASCADE,
    feed_url TEXT NOT NULL, source TEXT NOT NULL, title TEXT NOT NULL,
    published INTEGER NOT NULL, first_seen INTEGER NOT NULL, poll_gap INTEGER);
  CREATE INDEX IF NOT EXISTS articles_story ON articles (story_id);
  CREATE INDEX IF NOT EXISTS articles_feed ON articles (feed_url, first_seen);
  CREATE TABLE IF NOT EXISTS polls (
    url TEXT PRIMARY KEY, etag TEXT, last_modified TEXT, last_success INTEGER, last_error TEXT, last_error_at INTEGER);
  CREATE TABLE IF NOT EXISTS users (
    id INTEGER PRIMARY KEY, email TEXT NOT NULL UNIQUE, password TEXT NOT NULL, created INTEGER NOT NULL);
  CREATE TABLE IF NOT EXISTS sessions (
    token_hash TEXT PRIMARY KEY, user_id INTEGER NOT NULL REFERENCES users ON DELETE CASCADE, expires INTEGER NOT NULL);
  CREATE TABLE IF NOT EXISTS taste (
    user_id INTEGER NOT NULL, key TEXT NOT NULL, value REAL NOT NULL, PRIMARY KEY (user_id, key));
  CREATE TABLE IF NOT EXISTS follows (
    user_id INTEGER NOT NULL, word TEXT NOT NULL COLLATE NOCASE, PRIMARY KEY (user_id, word));
  CREATE TABLE IF NOT EXISTS reactions (
    user_id INTEGER NOT NULL, story_id INTEGER NOT NULL REFERENCES stories ON DELETE CASCADE,
    opened INTEGER NOT NULL DEFAULT 0, liked INTEGER NOT NULL DEFAULT 0, hidden INTEGER NOT NULL DEFAULT 0,
    effects TEXT NOT NULL DEFAULT '{}', -- taste changes made by each action, so undo can reverse them exactly
    PRIMARY KEY (user_id, story_id));
  CREATE INDEX IF NOT EXISTS reactions_story ON reactions (story_id);`;

export const NO_ACCOUNT = 0; // owns the taste saved before Beat had accounts, until the first sign-up takes it over

// Before accounts, taste sat in a "weights" table and in columns on "stories".
const MOVE_TO_ACCOUNTS = `
  INSERT INTO taste SELECT ${NO_ACCOUNT}, key, value FROM weights;
  INSERT INTO reactions SELECT ${NO_ACCOUNT}, id, opened, liked, hidden, effects FROM stories WHERE opened OR liked OR hidden;
  DROP TABLE weights;
  ALTER TABLE stories DROP COLUMN opened;
  ALTER TABLE stories DROP COLUMN liked;
  ALTER TABLE stories DROP COLUMN hidden;
  ALTER TABLE stories DROP COLUMN effects;`;

export function prepareDatabase(db, transaction) {
  db.exec('PRAGMA busy_timeout = 5000; PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON;');
  const isBeforeAccounts = Boolean(db.prepare("SELECT 1 FROM sqlite_master WHERE name = 'weights'").get());
  transaction(() => {
    db.exec(TABLES);
    if (isBeforeAccounts) db.exec(MOVE_TO_ACCOUNTS);
  });
}
