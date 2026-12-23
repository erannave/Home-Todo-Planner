import type { Database } from "bun:sqlite";
import {
  addDays,
  getToday,
  normalizeToDay,
  toLocalDateString,
} from "./utils/date";

/** Create or upgrade the tables, then turn on foreign key enforcement. */
export function initSchema(db: Database, today: Date = getToday()): void {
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

  addColumn(db, "tasks", "recurrence_type", "TEXT NOT NULL DEFAULT 'interval'");
  addColumn(db, "tasks", "recurrence_day", "INTEGER");

  // All of these are local dates (YYYY-MM-DD), except cleared_completed_at.
  // When the schedule was last edited; a never-completed task counts from here
  addStartDates(db, today);
  // The task is not due before this date
  addColumn(db, "tasks", "postponed_until", "TEXT");
  // The due date that the last completion was for
  addColumn(db, "tasks", "last_due_on", "TEXT");
  // last_completed_at and last_due_on as they were when the history was cleared
  addColumn(db, "tasks", "cleared_completed_at", "TEXT");
  addColumn(db, "tasks", "cleared_due_on", "TEXT");
  // What a completion replaced, so that deleting it can restore the schedule
  addColumn(db, "task_completions", "due_on", "TEXT");
  addColumn(db, "task_completions", "postponed_until", "TEXT");

  migratePostponeDays(db, today);
  enableForeignKeys(db);

  // Sessions are unused since the login was removed
  db.exec("DROP TABLE IF EXISTS sessions;");
}

function hasColumn(db: Database, table: string, column: string): boolean {
  return db
    .query<{ name: string }, []>(`PRAGMA table_info(${table})`)
    .all()
    .some((c) => c.name === column);
}

function addColumn(
  db: Database,
  table: string,
  column: string,
  definition: string,
): void {
  if (hasColumn(db, table, column)) return;
  db.exec(`ALTER TABLE ${table} ADD COLUMN ${column} ${definition};`);
}

/**
 * Never-completed tasks used to count from the current day. Start them at the
 * upgrade, or they would suddenly be overdue since the day they were created.
 */
function addStartDates(db: Database, today: Date): void {
  if (hasColumn(db, "tasks", "starts_on")) return;
  db.transaction(() => {
    addColumn(db, "tasks", "starts_on", "TEXT");
    db.run(
      `UPDATE tasks SET starts_on = ?
       WHERE is_recurring = 1 AND last_completed_at IS NULL`,
      [toLocalDateString(today)],
    );
  })();
}

/**
 * postpone_days was counted from the current day for some tasks, so they never
 * came due. Replace it with the date that the task currently shows.
 */
function migratePostponeDays(db: Database, today: Date): void {
  if (!hasColumn(db, "tasks", "postpone_days")) return;

  db.transaction(() => {
    const postponed = db
      .query<
        {
          id: number;
          postpone_days: number;
          interval_days: number | null;
          recurrence_type: string;
          last_completed_at: string | null;
        },
        []
      >(
        `SELECT id, postpone_days, interval_days, recurrence_type, last_completed_at
         FROM tasks WHERE is_recurring = 1 AND postpone_days > 0`,
      )
      .all();

    for (const task of postponed) {
      const until =
        task.recurrence_type === "interval" && task.last_completed_at
          ? addDays(
              normalizeToDay(new Date(task.last_completed_at)),
              (task.interval_days ?? 0) + task.postpone_days,
            )
          : addDays(today, task.postpone_days);
      db.run("UPDATE tasks SET postponed_until = ? WHERE id = ?", [
        toLocalDateString(until),
        task.id,
      ]);
    }

    db.exec("ALTER TABLE tasks DROP COLUMN postpone_days;");
  })();
}

/**
 * Older versions never enforced foreign keys, so deletes left references
 * behind. They must go first: SQLite would reject later writes to those rows.
 */
function enableForeignKeys(db: Database): void {
  db.exec(`
    UPDATE tasks SET category_id = NULL
      WHERE category_id NOT IN (SELECT id FROM categories);
    UPDATE tasks SET assigned_member_id = NULL
      WHERE assigned_member_id NOT IN (SELECT id FROM household_members);
    DELETE FROM task_completions
      WHERE task_id NOT IN (SELECT id FROM tasks);
    UPDATE task_completions SET completed_by_member_id = NULL
      WHERE completed_by_member_id NOT IN (SELECT id FROM household_members);
    PRAGMA foreign_keys = ON;
  `);
}
