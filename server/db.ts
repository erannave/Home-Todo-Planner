import { Database } from "bun:sqlite";
import { mkdirSync } from "node:fs";
import { dirname } from "node:path";

const databasePath = process.env.DATABASE_PATH || "./data/chores.db";
mkdirSync(dirname(databasePath), { recursive: true });
const db = new Database(databasePath, { create: true });
db.exec("PRAGMA journal_mode = WAL;");

// Initialize tables
db.exec(`
  CREATE TABLE IF NOT EXISTS users (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    username TEXT NOT NULL UNIQUE,
    password_hash TEXT NOT NULL,
    created_at TEXT DEFAULT CURRENT_TIMESTAMP
  );

  CREATE TABLE IF NOT EXISTS household_members (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id INTEGER NOT NULL,
    name TEXT NOT NULL,
    created_at TEXT DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
  );

  CREATE TABLE IF NOT EXISTS categories (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id INTEGER NOT NULL,
    name TEXT NOT NULL,
    color TEXT DEFAULT '#6b7280',
    created_at TEXT DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
  );

  CREATE TABLE IF NOT EXISTS tasks (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id INTEGER NOT NULL,
    name TEXT NOT NULL,
    notes TEXT,
    interval_days INTEGER DEFAULT 7,
    is_recurring INTEGER NOT NULL DEFAULT 1,
    due_date TEXT,
    category_id INTEGER,
    assigned_member_id INTEGER,
    last_completed_at TEXT,
    postpone_days INTEGER NOT NULL DEFAULT 0,
    recurrence_type TEXT NOT NULL DEFAULT 'interval',
    recurrence_day INTEGER,
    created_at TEXT DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,
    FOREIGN KEY (category_id) REFERENCES categories(id) ON DELETE SET NULL,
    FOREIGN KEY (assigned_member_id) REFERENCES household_members(id) ON DELETE SET NULL
  );

  CREATE TABLE IF NOT EXISTS task_completions (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    task_id INTEGER NOT NULL,
    completed_by_member_id INTEGER,
    completed_at TEXT DEFAULT CURRENT_TIMESTAMP,
    notes TEXT,
    FOREIGN KEY (task_id) REFERENCES tasks(id) ON DELETE CASCADE,
    FOREIGN KEY (completed_by_member_id) REFERENCES household_members(id) ON DELETE SET NULL
  );
`);

// Migration for existing databases (no migration system; ALTER throws if column exists)
try {
  db.exec(
    "ALTER TABLE tasks ADD COLUMN postpone_days INTEGER NOT NULL DEFAULT 0;",
  );
} catch {
  // column already exists
}

try {
  db.exec(
    "ALTER TABLE tasks ADD COLUMN recurrence_type TEXT NOT NULL DEFAULT 'interval';",
  );
} catch {
  // column already exists
}

try {
  db.exec("ALTER TABLE tasks ADD COLUMN recurrence_day INTEGER;");
} catch {
  // column already exists
}

// Sessions are unused since the login was removed
db.exec("DROP TABLE IF EXISTS sessions;");

export { db };
