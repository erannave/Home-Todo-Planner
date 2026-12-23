import { Database } from "bun:sqlite";
import { describe, expect, test } from "bun:test";
import { initSchema } from "../schema";
import { getTasksForUser } from "../services/task.service";
import { toLocalDateString } from "../utils/date";

/** The parts of the 0.2.0 schema that the upgrade touches, foreign keys off. */
function createOldDb(): Database {
  const db = new Database(":memory:");
  db.exec(`
    CREATE TABLE users (id INTEGER PRIMARY KEY AUTOINCREMENT, username TEXT NOT NULL UNIQUE, password_hash TEXT NOT NULL, created_at TEXT DEFAULT CURRENT_TIMESTAMP);
    CREATE TABLE tasks (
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
      created_at TEXT DEFAULT CURRENT_TIMESTAMP
    );
    INSERT INTO users (username, password_hash) VALUES ('main', '');
  `);
  return db;
}

describe("initSchema on an older database", () => {
  test("turns postpone_days into the date the task was showing", () => {
    const db = createOldDb();
    db.exec(`
      INSERT INTO tasks (user_id, name, last_completed_at, postpone_days) VALUES
        (1, 'a completed', '2024-03-10T12:00:00.000Z', 5),
        (1, 'b never completed', NULL, 5),
        (1, 'c not postponed', NULL, 0);
    `);

    initSchema(db, new Date(2024, 2, 15));
    initSchema(db, new Date(2024, 2, 16)); // Every later start is a no-op

    expect(getTasksForUser(1, db).map((t) => t.postponed_until)).toEqual([
      "2024-03-22",
      "2024-03-20",
      null,
    ]);
  });

  test("never-completed tasks keep the due date they were showing", () => {
    const db = createOldDb();
    db.exec(`
      ALTER TABLE tasks ADD COLUMN recurrence_type TEXT NOT NULL DEFAULT 'interval';
      ALTER TABLE tasks ADD COLUMN recurrence_day INTEGER;
      INSERT INTO tasks (user_id, name, interval_days, recurrence_type, recurrence_day, created_at)
        VALUES (1, 'a', 1, 'weekly', 1, '2023-01-01 12:00:00');
    `);

    initSchema(db, new Date(2024, 2, 15)); // Friday
    initSchema(db, new Date(2024, 3, 15)); // Later starts must not move it

    const [task] = getTasksForUser(1, db);
    expect(toLocalDateString(new Date(task.next_due))).toBe("2024-03-18");
  });

  test("removes broken references and enforces foreign keys", () => {
    const db = createOldDb();
    db.exec(`
      INSERT INTO tasks (user_id, name, category_id, assigned_member_id) VALUES (1, 'a', 8, 9);
      CREATE TABLE task_completions (id INTEGER PRIMARY KEY, task_id INTEGER NOT NULL, completed_by_member_id INTEGER, completed_at TEXT, notes TEXT);
      INSERT INTO task_completions (task_id, completed_by_member_id) VALUES (1, 9), (77, NULL);
    `);

    initSchema(db);

    expect(
      db.query("SELECT category_id, assigned_member_id FROM tasks").all(),
    ).toEqual([{ category_id: null, assigned_member_id: null }]);
    expect(
      db
        .query("SELECT task_id, completed_by_member_id FROM task_completions")
        .all(),
    ).toEqual([{ task_id: 1, completed_by_member_id: null }]);
    expect(db.query("PRAGMA foreign_keys").get()).toEqual({ foreign_keys: 1 });
  });
});
