// Type definitions for database queries

export interface TaskRow {
  id: number;
  name: string;
  notes: string | null;
  interval_days: number | null;
  is_recurring: number;
  due_date: string | null;
  category_id: number | null;
  category_name: string | null;
  category_color: string | null;
  assigned_member_id: number | null;
  assigned_member_name: string | null;
  last_completed_at: string | null;
  last_due_on: string | null;
  postponed_until: string | null;
  starts_on: string | null;
  created_at: string;
  recurrence_type: string;
  recurrence_day: number | null;
}

export interface HistoryRow {
  id: number;
  task_id: number;
  task_name: string;
  is_recurring: number;
  completed_by_name: string | null;
  completed_at: string;
  notes: string | null;
}

export interface MemberRow {
  id: number;
  name: string;
  created_at: string;
}

export interface CategoryRow {
  id: number;
  name: string;
  color: string;
  created_at: string;
}

// "pending" is due today; "upcoming" is not due yet and was never completed
export type TaskStatus = "done" | "upcoming" | "pending" | "overdue";

export interface TaskWithStatus extends TaskRow {
  status: TaskStatus;
  next_due: string;
}
