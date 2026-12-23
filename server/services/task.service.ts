import type { Database } from "bun:sqlite";
import { db as defaultDb } from "../db";
import type { TaskRow, TaskStatus, TaskWithStatus } from "../types";
import {
  addDays,
  addMonthsClamped,
  getToday,
  nearestMonthlyDay,
  nearestWeekday,
  nextMonthlyDayOnOrAfter,
  nextWeekdayOnOrAfter,
  normalizeToDay,
  parseLocalDate,
  toLocalDateString,
} from "../utils/date";
import { getLatestCompletion } from "./history.service";

// Pure function for calculating task status - highly testable
export interface TaskStatusInput {
  is_recurring: number;
  last_completed_at: string | null;
  interval_days: number | null;
  /** For recurring tasks, the optional first due date */
  due_date: string | null;
  recurrence_type: string;
  recurrence_day: number | null;
  last_due_on?: string | null;
  postponed_until?: string | null;
  starts_on?: string | null;
  created_at?: string | null;
}

export interface TaskStatusResult {
  status: TaskStatus;
  nextDue: Date;
}

/**
 * Calculate the status of a task based on its properties and the current date.
 * This is a pure function that can be easily unit tested.
 *
 * @param task - The task properties needed for status calculation
 * @param today - Optional date to use as "today" (defaults to current date, normalized to midnight)
 */
export function calculateTaskStatus(
  task: TaskStatusInput,
  today: Date = getToday(),
): TaskStatusResult {
  if (!task.is_recurring && !task.due_date) {
    return { status: "upcoming", nextDue: today };
  }

  const nextDue = calculateNextDue(task, today);
  const nextDueDay = normalizeToDay(nextDue);
  let status: TaskStatus;
  if (nextDueDay < today) {
    status = "overdue";
  } else if (nextDueDay.getTime() === today.getTime()) {
    status = "pending";
  } else {
    status = task.is_recurring && task.last_completed_at ? "done" : "upcoming";
  }
  return { status, nextDue };
}

/** `today` is only the start of a task that has no other start date. */
function calculateNextDue(task: TaskStatusInput, today: Date): Date {
  if (!task.is_recurring) {
    return task.due_date ? parseLocalDate(task.due_date) : today;
  }

  const postponedUntil = task.postponed_until
    ? parseLocalDate(task.postponed_until)
    : null;

  if (task.recurrence_type === "weekly" || task.recurrence_type === "monthly") {
    const schedule = fixedDaySchedule(task);
    let nextDue = task.last_completed_at
      ? nextFixedDayAfterCompletion(
          schedule,
          normalizeToDay(new Date(task.last_completed_at)),
          task.last_due_on ? parseLocalDate(task.last_due_on) : null,
        )
      : schedule.onOrAfter(startDay(task, today));

    // Postponed tasks stay on their weekday or day of month: they skip whole
    // periods. An occurrence exactly on the date is not skipped.
    while (postponedUntil && nextDue < postponedUntil) {
      nextDue = schedule.next(nextDue);
    }
    return nextDue;
  }

  // Interval recurrence (default)
  const nextDue = task.last_completed_at
    ? addDays(new Date(task.last_completed_at), task.interval_days ?? 0)
    : startDay(task, today);
  return postponedUntil && nextDue < postponedUntil ? postponedUntil : nextDue;
}

/** The day that a never-completed task counts from. */
function startDay(task: TaskStatusInput, today: Date): Date {
  if (task.due_date) return parseLocalDate(task.due_date);
  if (task.starts_on) return parseLocalDate(task.starts_on);
  if (task.created_at) {
    // SQLite's CURRENT_TIMESTAMP is UTC, without saying so
    return normalizeToDay(new Date(`${task.created_at.replace(" ", "T")}Z`));
  }
  return today;
}

interface FixedDaySchedule {
  /** The first occurrence on or after a day */
  onOrAfter(day: Date): Date;
  /** The occurrence closest to a day */
  nearest(day: Date): Date;
  /** The occurrence one full period (N weeks or months) later */
  next(occurrence: Date): Date;
}

function fixedDaySchedule(task: TaskStatusInput): FixedDaySchedule {
  const n = Math.max(1, task.interval_days ?? 1);
  const day = task.recurrence_day ?? 0;

  if (task.recurrence_type === "weekly") {
    return {
      onOrAfter: (from) => nextWeekdayOnOrAfter(from, day),
      nearest: (from) => nearestWeekday(from, day),
      next: (occurrence) => addDays(occurrence, 7 * n),
    };
  }
  return {
    onOrAfter: (from) => nextMonthlyDayOnOrAfter(from, day),
    nearest: (from) => nearestMonthlyDay(from, day),
    next: (occurrence) => addMonthsClamped(occurrence, n, day),
  };
}

function nextFixedDayAfterCompletion(
  schedule: FixedDaySchedule,
  completedDay: Date,
  lastDueOn: Date | null,
): Date {
  // Completions from older versions didn't record which occurrence they were for
  if (!lastDueOn) return schedule.next(schedule.nearest(completedDay));

  // Only differs from lastDueOn when the schedule was edited since
  const due = schedule.nearest(lastDueOn);
  if (completedDay < due) {
    // An early completion counts for the occurrence it is closest to
    const wasForDue =
      schedule.nearest(completedDay).getTime() === due.getTime();
    return wasForDue ? schedule.next(due) : due;
  }

  // On time or late: the first occurrence that is still ahead stays due
  let nextDue = schedule.next(due);
  while (nextDue <= completedDay) nextDue = schedule.next(nextDue);
  return nextDue;
}

// Validation

export interface TaskValidation {
  valid: boolean;
  error?: string;
}

export function validateTaskData(data: {
  name?: string;
  is_recurring?: boolean;
  interval_days?: number | null;
  recurrence_type?: string;
  recurrence_day?: number | null;
  due_date?: string | null;
}): TaskValidation {
  if (!data.name) {
    return { valid: false, error: "Name is required" };
  }
  if (data.due_date && !isCalendarDate(data.due_date)) {
    return { valid: false, error: "Due date must be a valid YYYY-MM-DD date" };
  }
  if (data.is_recurring) {
    const recurrenceType = data.recurrence_type ?? "interval";

    if (recurrenceType === "interval") {
      if (!data.interval_days) {
        return {
          valid: false,
          error: "Interval is required for recurring tasks",
        };
      }
    } else {
      // weekly / monthly: interval_days is the period multiplier N (>= 1)
      if (!data.interval_days || data.interval_days < 1) {
        return {
          valid: false,
          error: "Repeat count must be at least 1",
        };
      }
      if (recurrenceType === "weekly") {
        const day = data.recurrence_day;
        if (day == null || day < 0 || day > 6) {
          return {
            valid: false,
            error: "A valid weekday is required for weekly tasks",
          };
        }
      } else if (recurrenceType === "monthly") {
        const day = data.recurrence_day;
        if (day == null || day < 1 || day > 31) {
          return {
            valid: false,
            error: "A valid day of month is required for monthly tasks",
          };
        }
      }
    }
  }
  return { valid: true };
}

function isCalendarDate(value: string): boolean {
  return (
    /^\d{4}-\d{2}-\d{2}$/.test(value) &&
    toLocalDateString(parseLocalDate(value)) === value
  );
}

// A day of slack, because the browser can be in a time zone ahead of the server
const MAX_COMPLETION_LEAD_MS = 24 * 60 * 60 * 1000;

export function validateCompletionDate(value: unknown): TaskValidation {
  if (value === undefined || value === null || value === "") {
    return { valid: true };
  }
  const time = typeof value === "string" ? new Date(value).getTime() : NaN;
  if (Number.isNaN(time)) {
    return { valid: false, error: "Completion date is invalid" };
  }
  if (time > Date.now() + MAX_COMPLETION_LEAD_MS) {
    return { valid: false, error: "Completion date can't be in the future" };
  }
  return { valid: true };
}

// Database operations

export function getTasksForUser(
  userId: number,
  db: Database = defaultDb,
): TaskWithStatus[] {
  const tasks = db
    .query<TaskRow, [number]>(
      `SELECT
        t.id, t.name, t.notes, t.interval_days, t.is_recurring, t.due_date,
        t.category_id, c.name as category_name, c.color as category_color,
        t.assigned_member_id, m.name as assigned_member_name,
        t.last_completed_at, t.last_due_on, t.postponed_until, t.starts_on,
        t.created_at, t.recurrence_type, t.recurrence_day
      FROM tasks t
      LEFT JOIN categories c ON t.category_id = c.id
      LEFT JOIN household_members m ON t.assigned_member_id = m.id
      WHERE t.user_id = ? AND (t.is_recurring = 1 OR t.last_completed_at IS NULL)
      ORDER BY t.name`,
    )
    .all(userId);

  const today = getToday();

  return tasks.map((task) => {
    const { status, nextDue } = calculateTaskStatus(task, today);
    return { ...task, status, next_due: nextDue.toISOString() };
  });
}

export function getTaskById(
  taskId: number,
  userId: number,
  db: Database = defaultDb,
): { id: number } | null {
  return db
    .query<{ id: number }, [number, number]>(
      "SELECT id FROM tasks WHERE id = ? AND user_id = ?",
    )
    .get(taskId, userId);
}

export interface CreateTaskData {
  name: string;
  notes?: string | null;
  interval_days?: number | null;
  is_recurring?: boolean;
  due_date?: string | null;
  category_id?: number | null;
  assigned_member_id?: number | null;
  recurrence_type?: string;
  recurrence_day?: number | null;
}

// Resolve to NULL when another tab has already deleted the category or member
const OWN_CATEGORY = "(SELECT id FROM categories WHERE id = ? AND user_id = ?)";
const OWN_MEMBER =
  "(SELECT id FROM household_members WHERE id = ? AND user_id = ?)";

export function createTask(
  userId: number,
  data: CreateTaskData,
  db: Database = defaultDb,
): number {
  const isRecurring = data.is_recurring ?? true;
  const { recurrenceType, recurrenceDay } = resolveRecurrence(
    isRecurring,
    data,
  );
  const result = db.run(
    `INSERT INTO tasks (user_id, name, notes, interval_days, is_recurring, due_date, category_id, assigned_member_id, recurrence_type, recurrence_day)
     VALUES (?, ?, ?, ?, ?, ?, ${OWN_CATEGORY}, ${OWN_MEMBER}, ?, ?)`,
    [
      userId,
      data.name,
      data.notes ?? null,
      isRecurring ? (data.interval_days ?? null) : null,
      isRecurring ? 1 : 0,
      data.due_date || null,
      data.category_id ?? null,
      userId,
      data.assigned_member_id ?? null,
      userId,
      recurrenceType,
      recurrenceDay,
    ],
  );

  return Number(result.lastInsertRowid);
}

export function updateTask(
  taskId: number,
  userId: number,
  data: CreateTaskData,
  db: Database = defaultDb,
): void {
  const isRecurring = data.is_recurring ?? true;
  const { recurrenceType, recurrenceDay } = resolveRecurrence(
    isRecurring,
    data,
  );
  const current = db
    .query<
      Pick<
        TaskRow,
        | "is_recurring"
        | "interval_days"
        | "recurrence_type"
        | "recurrence_day"
        | "due_date"
        | "starts_on"
        | "postponed_until"
        | "last_completed_at"
        | "last_due_on"
      >,
      [number, number]
    >(
      `SELECT is_recurring, interval_days, recurrence_type, recurrence_day,
        due_date, starts_on, postponed_until, last_completed_at, last_due_on
      FROM tasks WHERE id = ? AND user_id = ?`,
    )
    .get(taskId, userId);
  if (!current) return;

  const intervalDays = isRecurring ? (data.interval_days ?? null) : null;
  const dueDate = data.due_date || null;
  const typeChanged = current.is_recurring !== (isRecurring ? 1 : 0);
  const scheduleChanged =
    typeChanged ||
    current.interval_days !== intervalDays ||
    current.recurrence_type !== recurrenceType ||
    current.recurrence_day !== recurrenceDay;

  let lastCompletedAt = current.last_completed_at;
  let lastDueOn = current.last_due_on;
  if (typeChanged) {
    // A completed one-time task is finished and hidden, so completions from
    // when it was recurring must not count. They count again on the way back.
    const latest = isRecurring ? getLatestCompletion(taskId, db) : null;
    lastCompletedAt = latest?.completed_at ?? null;
    lastDueOn = latest?.due_on ?? null;
  }

  db.run(
    `UPDATE tasks
     SET name = ?, notes = ?, interval_days = ?, is_recurring = ?, due_date = ?, category_id = ${OWN_CATEGORY}, assigned_member_id = ${OWN_MEMBER}, recurrence_type = ?, recurrence_day = ?, starts_on = ?, postponed_until = ?, last_completed_at = ?, last_due_on = ?
     WHERE id = ? AND user_id = ?`,
    [
      data.name,
      data.notes ?? null,
      intervalDays,
      isRecurring ? 1 : 0,
      dueDate,
      data.category_id ?? null,
      userId,
      data.assigned_member_id ?? null,
      userId,
      recurrenceType,
      recurrenceDay,
      // A new schedule must not make a never-completed task overdue since its creation
      scheduleChanged ? toLocalDateString(getToday()) : current.starts_on,
      // A newly chosen due date wins over an earlier postponement
      dueDate === current.due_date ? current.postponed_until : null,
      lastCompletedAt,
      lastDueOn,
      taskId,
      userId,
    ],
  );
}

/**
 * Normalize recurrence fields for persistence:
 * - non-recurring or interval tasks store recurrence_type='interval', recurrence_day=null
 * - weekly/monthly tasks keep their type and day
 */
function resolveRecurrence(
  isRecurring: boolean,
  data: { recurrence_type?: string; recurrence_day?: number | null },
): { recurrenceType: string; recurrenceDay: number | null } {
  const type = isRecurring ? (data.recurrence_type ?? "interval") : "interval";
  if (type === "weekly" || type === "monthly") {
    return { recurrenceType: type, recurrenceDay: data.recurrence_day ?? null };
  }
  return { recurrenceType: "interval", recurrenceDay: null };
}

export function deleteTask(
  taskId: number,
  userId: number,
  db: Database = defaultDb,
): void {
  db.run("DELETE FROM tasks WHERE id = ? AND user_id = ?", [taskId, userId]);
}

export interface CompleteTaskData {
  completed_by_member_id?: number | null;
  notes?: string | null;
  completed_at?: string | null;
}

/** Returns the ID of the history entry; deleting that entry undoes the completion. */
export function completeTask(
  taskId: number,
  data: CompleteTaskData,
  db: Database = defaultDb,
): number {
  const completedAt = data.completed_at
    ? new Date(data.completed_at)
    : new Date();

  return db.transaction(() => {
    const task = db
      .query<TaskStatusInput, [number]>("SELECT * FROM tasks WHERE id = ?")
      .get(taskId);
    // Backfilling an older completion must not move the schedule back
    const isLatest =
      !task?.last_completed_at ||
      completedAt >= new Date(task.last_completed_at);
    const dueOn =
      task?.is_recurring && isLatest
        ? toLocalDateString(calculateTaskStatus(task).nextDue)
        : null;

    const result = db.run(
      `INSERT INTO task_completions (task_id, completed_by_member_id, completed_at, notes, due_on, postponed_until)
       VALUES (?, (SELECT id FROM household_members WHERE id = ?), ?, ?, ?, ?)`,
      [
        taskId,
        data.completed_by_member_id || null,
        completedAt.toISOString(),
        data.notes || null,
        dueOn,
        isLatest ? (task?.postponed_until ?? null) : null,
      ],
    );

    if (isLatest) {
      db.run(
        "UPDATE tasks SET last_completed_at = ?, last_due_on = ?, postponed_until = NULL WHERE id = ?",
        [completedAt.toISOString(), dueOn, taskId],
      );
    }
    return Number(result.lastInsertRowid);
  })();
}

/**
 * Push the due date of every recurring task for a user forward by `days`.
 * Cumulative: postponing again extends the postponement. Returns the number of
 * tasks updated.
 */
export function postponeAllRecurringTasks(
  userId: number,
  days: number,
  db: Database = defaultDb,
  today: Date = getToday(),
): number {
  return db.transaction(() => {
    const tasks = db
      .query<TaskStatusInput & { id: number }, [number]>(
        "SELECT * FROM tasks WHERE user_id = ? AND is_recurring = 1",
      )
      .all(userId);

    for (const task of tasks) {
      db.run("UPDATE tasks SET postponed_until = ? WHERE id = ?", [
        toLocalDateString(addDays(postponeFrom(task, today), days)),
        task.id,
      ]);
    }
    return tasks.length;
  })();
}

/** The day that postponing counts from. */
function postponeFrom(task: TaskStatusInput, today: Date): Date {
  if (task.recurrence_type === "interval") {
    const { nextDue } = calculateTaskStatus(task, today);
    return !task.last_completed_at && nextDue < today ? today : nextDue;
  }
  // Fixed-day tasks skip the occurrences between today and the new date
  const previous = task.postponed_until
    ? parseLocalDate(task.postponed_until)
    : today;
  return previous > today ? previous : today;
}
