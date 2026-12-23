import type { Database } from "bun:sqlite";
import { db as defaultDb } from "../db";
import type { HistoryRow } from "../types";

export function getHistoryForUser(
  userId: number,
  db: Database = defaultDb,
): HistoryRow[] {
  return db
    .query<HistoryRow, [number]>(
      `SELECT
        tc.id, tc.task_id, t.name as task_name, t.is_recurring,
        m.name as completed_by_name, tc.completed_at, tc.notes
      FROM task_completions tc
      JOIN tasks t ON tc.task_id = t.id
      LEFT JOIN household_members m ON tc.completed_by_member_id = m.id
      WHERE t.user_id = ?
      ORDER BY tc.completed_at DESC
      LIMIT 100`,
    )
    .all(userId);
}

export interface HistoryEntryInfo {
  id: number;
  task_id: number;
}

export function getHistoryEntry(
  entryId: number,
  userId: number,
  db: Database = defaultDb,
): HistoryEntryInfo | null {
  return db
    .query<HistoryEntryInfo, [number, number]>(
      `SELECT tc.id, tc.task_id FROM task_completions tc
       JOIN tasks t ON tc.task_id = t.id
       WHERE tc.id = ? AND t.user_id = ?`,
    )
    .get(entryId, userId);
}

interface CompletionState {
  completed_at: string;
  due_on: string | null;
}

/** The completion that a recurring task's schedule continues from. */
export function getLatestCompletion(
  taskId: number,
  db: Database = defaultDb,
): CompletionState | null {
  // Clearing the history deletes the entries, but keeps the last state
  return db
    .query<CompletionState, [number, number]>(
      `SELECT completed_at, due_on FROM (
         SELECT completed_at, due_on, id FROM task_completions WHERE task_id = ?
         UNION ALL
         SELECT cleared_completed_at, cleared_due_on, 0 FROM tasks
         WHERE id = ? AND cleared_completed_at IS NOT NULL
       )
       ORDER BY completed_at DESC, id DESC LIMIT 1`,
    )
    .get(taskId, taskId);
}

/**
 * Delete a completion. Deleting the latest one also undoes it: the task gets
 * back the due date and postponement it had before.
 */
export function deleteHistoryEntry(
  entryId: number,
  taskId: number,
  db: Database = defaultDb,
): void {
  db.transaction(() => {
    const entry = db
      .query<
        { completed_at: string; postponed_until: string | null },
        [number]
      >(
        "SELECT completed_at, postponed_until FROM task_completions WHERE id = ?",
      )
      .get(entryId);
    const task = db
      .query<
        { is_recurring: number; last_completed_at: string | null },
        [number]
      >("SELECT is_recurring, last_completed_at FROM tasks WHERE id = ?")
      .get(taskId);
    if (!entry || !task) return;

    db.run("DELETE FROM task_completions WHERE id = ?", [entryId]);

    const wasLatest =
      !task.last_completed_at ||
      new Date(entry.completed_at) >= new Date(task.last_completed_at);
    if (!wasLatest) return;

    // Earlier entries of a one-time task are from when it was recurring
    const latest = task.is_recurring ? getLatestCompletion(taskId, db) : null;

    // Keep a postponement that was made after the deleted completion
    db.run(
      `UPDATE tasks SET last_completed_at = ?, last_due_on = ?,
         postponed_until = COALESCE(postponed_until, ?)
       WHERE id = ?`,
      [
        latest?.completed_at ?? null,
        latest?.due_on ?? null,
        entry.postponed_until,
        taskId,
      ],
    );
  })();
}

/** Delete all completions, but keep every task's schedule as it is. */
export function clearHistoryForUser(
  userId: number,
  db: Database = defaultDb,
): void {
  db.transaction(() => {
    db.run(
      `DELETE FROM task_completions WHERE task_id IN (
        SELECT id FROM tasks WHERE user_id = ?
      )`,
      [userId],
    );
    db.run(
      `UPDATE tasks SET cleared_completed_at = last_completed_at,
         cleared_due_on = last_due_on
       WHERE user_id = ?`,
      [userId],
    );
  })();
}
