import { describe, expect, test } from "bun:test";
import {
  calculateTaskStatus,
  completeTask,
  createTask,
  deleteTask,
  getTaskById,
  getTasksForUser,
  postponeAllRecurringTasks,
  updateTask,
  validateCompletionDate,
  validateTaskData,
} from "../../services/task.service";
import { deleteCategory } from "../../services/category.service";
import { deleteHistoryEntry } from "../../services/history.service";
import { deleteMember } from "../../services/member.service";
import { addDays, normalizeToDay, toLocalDateString } from "../../utils/date";
import {
  createTestCategory,
  createTestMember,
  createTestTask,
  createTestUser,
  daysAgo,
  daysFromNow,
} from "../fixtures";
import { createTestDb } from "../setup";

const day = (date: string) => new Date(`${date}T00:00:00`);

describe("calculateTaskStatus", () => {
  // Use a fixed "today" for deterministic tests (2024-03-15 is a Friday)
  const today = new Date("2024-03-15T00:00:00");

  describe("non-recurring tasks", () => {
    test("without due date returns upcoming status", () => {
      const result = calculateTaskStatus(
        {
          is_recurring: 0,
          last_completed_at: null,
          interval_days: null,
          due_date: null,
          recurrence_type: "interval",
          recurrence_day: null,
        },
        today,
      );

      expect(result.status).toBe("upcoming");
      expect(result.nextDue.getTime()).toBe(today.getTime());
    });

    test("due today returns pending status", () => {
      const result = calculateTaskStatus(
        {
          is_recurring: 0,
          last_completed_at: null,
          interval_days: null,
          due_date: "2024-03-15T00:00:00",
          recurrence_type: "interval",
          recurrence_day: null,
        },
        today,
      );

      expect(result.status).toBe("pending");
    });

    test("due in future returns upcoming status", () => {
      const result = calculateTaskStatus(
        {
          is_recurring: 0,
          last_completed_at: null,
          interval_days: null,
          due_date: "2024-03-20T00:00:00",
          recurrence_type: "interval",
          recurrence_day: null,
        },
        today,
      );

      expect(result.status).toBe("upcoming");
    });

    test("due yesterday returns overdue status", () => {
      const result = calculateTaskStatus(
        {
          is_recurring: 0,
          last_completed_at: null,
          interval_days: null,
          due_date: "2024-03-14T00:00:00",
          recurrence_type: "interval",
          recurrence_day: null,
        },
        today,
      );

      expect(result.status).toBe("overdue");
    });
  });

  describe("recurring tasks (interval)", () => {
    test("never completed is due on its first day", () => {
      const result = calculateTaskStatus(
        {
          is_recurring: 1,
          last_completed_at: null,
          interval_days: 7,
          due_date: null,
          recurrence_type: "interval",
          recurrence_day: null,
        },
        today,
      );

      expect(result.status).toBe("pending");
      expect(result.nextDue.getTime()).toBe(today.getTime());
    });

    test("completed within interval returns done status", () => {
      // Completed yesterday, interval is 7 days, so not due yet
      const result = calculateTaskStatus(
        {
          is_recurring: 1,
          last_completed_at: "2024-03-14T00:00:00",
          interval_days: 7,
          due_date: null,
          recurrence_type: "interval",
          recurrence_day: null,
        },
        today,
      );

      expect(result.status).toBe("done");
    });

    test("due today (at interval boundary) returns pending status", () => {
      // Completed 7 days ago, interval is 7 days, so due today
      const result = calculateTaskStatus(
        {
          is_recurring: 1,
          last_completed_at: "2024-03-08T00:00:00",
          interval_days: 7,
          due_date: null,
          recurrence_type: "interval",
          recurrence_day: null,
        },
        today,
      );

      expect(result.status).toBe("pending");
    });

    test("past due (beyond interval) returns overdue status", () => {
      // Completed 14 days ago, interval is 7 days, so overdue
      const result = calculateTaskStatus(
        {
          is_recurring: 1,
          last_completed_at: "2024-03-01T00:00:00",
          interval_days: 7,
          due_date: null,
          recurrence_type: "interval",
          recurrence_day: null,
        },
        today,
      );

      expect(result.status).toBe("overdue");
    });

    test("handles different interval lengths", () => {
      // Completed 3 days ago, interval is 3 days, so due today
      const result = calculateTaskStatus(
        {
          is_recurring: 1,
          last_completed_at: "2024-03-12T00:00:00",
          interval_days: 3,
          due_date: null,
          recurrence_type: "interval",
          recurrence_day: null,
        },
        today,
      );

      expect(result.status).toBe("pending");
    });

    test("postponing shifts an overdue completed task back to done", () => {
      // Completed 14 days ago, interval 7 → normally overdue, but postponed to
      // 2024-03-18, which is after today.
      const result = calculateTaskStatus(
        {
          is_recurring: 1,
          last_completed_at: "2024-03-01T00:00:00",
          interval_days: 7,
          due_date: null,
          postponed_until: "2024-03-18",
          recurrence_type: "interval",
          recurrence_day: null,
        },
        today,
      );

      expect(result.status).toBe("done");
      expect(normalizeToDay(result.nextDue).getTime()).toBe(
        new Date("2024-03-18T00:00:00").getTime(),
      );
    });

    test("postponing shifts a never-completed task to upcoming until the shifted date", () => {
      // Never completed, postponed to 2024-03-20, which is in the future.
      const result = calculateTaskStatus(
        {
          is_recurring: 1,
          last_completed_at: null,
          interval_days: 7,
          due_date: null,
          postponed_until: "2024-03-20",
          recurrence_type: "interval",
          recurrence_day: null,
        },
        today,
      );

      expect(result.status).toBe("upcoming");
      expect(normalizeToDay(result.nextDue).getTime()).toBe(
        new Date("2024-03-20T00:00:00").getTime(),
      );
    });

    test("never-completed task becomes overdue the day after it was created", () => {
      const task = {
        is_recurring: 1,
        last_completed_at: null,
        interval_days: 7,
        due_date: null,
        created_at: "2024-03-14 12:00:00",
        recurrence_type: "interval",
        recurrence_day: null,
      };

      expect(calculateTaskStatus(task, day("2024-03-14")).status).toBe(
        "pending",
      );
      expect(calculateTaskStatus(task, today).status).toBe("overdue");
    });

    test("first due date decides when a never-completed task is due", () => {
      const task = {
        is_recurring: 1,
        last_completed_at: null,
        interval_days: 7,
        due_date: "2024-03-20",
        created_at: "2024-03-01 12:00:00",
        recurrence_type: "interval",
        recurrence_day: null,
      };

      expect(calculateTaskStatus(task, today).status).toBe("upcoming");
      expect(calculateTaskStatus(task, day("2024-03-20")).status).toBe(
        "pending",
      );
      expect(calculateTaskStatus(task, day("2024-03-21")).status).toBe(
        "overdue",
      );
    });

    test("a postponed never-completed task comes due and then goes overdue", () => {
      const task = {
        is_recurring: 1,
        last_completed_at: null,
        interval_days: 7,
        due_date: null,
        created_at: "2024-03-13 12:00:00",
        postponed_until: "2024-03-20",
        recurrence_type: "interval",
        recurrence_day: null,
      };

      expect(calculateTaskStatus(task, day("2024-03-20")).status).toBe(
        "pending",
      );
      expect(calculateTaskStatus(task, day("2024-03-21")).status).toBe(
        "overdue",
      );
    });
  });

  describe("recurring tasks (weekly)", () => {
    // today = Fri 2024-03-15. Weekdays: 0=Sun .. 5=Fri .. 6=Sat
    test("never completed: due on the next occurrence of the weekday", () => {
      // Next Monday (day 1) on/after Fri 2024-03-15 is 2024-03-18
      const result = calculateTaskStatus(
        {
          is_recurring: 1,
          last_completed_at: null,
          interval_days: 1,
          due_date: null,
          recurrence_type: "weekly",
          recurrence_day: 1,
        },
        today,
      );

      expect(result.status).toBe("upcoming");
      expect(normalizeToDay(result.nextDue).getTime()).toBe(
        new Date("2024-03-18T00:00:00").getTime(),
      );
    });

    test("never completed: due today when today is the weekday → pending", () => {
      // Friday = day 5, today is Friday
      const result = calculateTaskStatus(
        {
          is_recurring: 1,
          last_completed_at: null,
          interval_days: 1,
          due_date: null,
          recurrence_type: "weekly",
          recurrence_day: 5,
        },
        today,
      );

      expect(result.status).toBe("pending");
      expect(normalizeToDay(result.nextDue).getTime()).toBe(
        new Date("2024-03-15T00:00:00").getTime(),
      );
    });

    test("completed a day early (Sat) snaps to that week's Monday then +7", () => {
      // Weekly on Monday (day 1). Completed Sat 2024-03-16 (the day before the
      // Monday). nearestWeekday → Mon 2024-03-18; +7 → Mon 2024-03-25.
      const result = calculateTaskStatus(
        {
          is_recurring: 1,
          last_completed_at: "2024-03-16T12:00:00",
          interval_days: 1,
          due_date: null,
          recurrence_type: "weekly",
          recurrence_day: 1,
        },
        today,
      );

      expect(normalizeToDay(result.nextDue).getTime()).toBe(
        new Date("2024-03-25T00:00:00").getTime(),
      );
    });

    test("completed a day late (Tue) snaps to the same Monday then +7 (skips the week)", () => {
      // Weekly on Monday. Completed Tue 2024-03-19, one day after Mon 2024-03-18.
      // nearestWeekday → Mon 2024-03-18; +7 → Mon 2024-03-25 (same as the early case).
      const result = calculateTaskStatus(
        {
          is_recurring: 1,
          last_completed_at: "2024-03-19T12:00:00",
          interval_days: 1,
          due_date: null,
          recurrence_type: "weekly",
          recurrence_day: 1,
        },
        today,
      );

      expect(normalizeToDay(result.nextDue).getTime()).toBe(
        new Date("2024-03-25T00:00:00").getTime(),
      );
    });

    test("multiplier N=2: next is nearest weekday + 14", () => {
      // Every 2 weeks on Monday. Completed Mon 2024-03-18; +14 → Mon 2024-04-01.
      const result = calculateTaskStatus(
        {
          is_recurring: 1,
          last_completed_at: "2024-03-18T00:00:00",
          interval_days: 2,
          due_date: null,
          recurrence_type: "weekly",
          recurrence_day: 1,
        },
        today,
      );

      expect(normalizeToDay(result.nextDue).getTime()).toBe(
        new Date("2024-04-01T00:00:00").getTime(),
      );
    });

    test("postpone advances a weekly task one whole week, staying on the weekday", () => {
      // Weekly on Monday. Completed Mon 2024-03-11 → next Mon 2024-03-18, which is
      // inside the window [03-15, 03-20). Postpone advances one full week to the
      // next Monday 2024-03-25 (NOT a raw +5 → 03-23).
      const result = calculateTaskStatus(
        {
          is_recurring: 1,
          last_completed_at: "2024-03-11T00:00:00",
          interval_days: 1,
          due_date: null,
          postponed_until: "2024-03-20",
          recurrence_type: "weekly",
          recurrence_day: 1,
        },
        today,
      );

      expect(result.status).toBe("done");
      expect(normalizeToDay(result.nextDue).getDay()).toBe(1); // still a Monday
      expect(normalizeToDay(result.nextDue).getTime()).toBe(
        new Date("2024-03-25T00:00:00").getTime(),
      );
    });

    test("postpone leaves a weekly task untouched when its occurrence is past the window", () => {
      // Next Mon 2024-03-18 is outside the window [03-15, 03-17). Unchanged.
      const result = calculateTaskStatus(
        {
          is_recurring: 1,
          last_completed_at: "2024-03-11T00:00:00",
          interval_days: 1,
          due_date: null,
          postponed_until: "2024-03-17",
          recurrence_type: "weekly",
          recurrence_day: 1,
        },
        today,
      );

      expect(normalizeToDay(result.nextDue).getTime()).toBe(
        new Date("2024-03-18T00:00:00").getTime(),
      );
    });

    test("postpone with a large window skips multiple whole weeks", () => {
      // Next Mon 2024-03-18 with a 30-day window [03-15, 04-14). Advances week by
      // week (03-25, 04-01, 04-08) until 2024-04-15 clears the window — still Monday.
      const result = calculateTaskStatus(
        {
          is_recurring: 1,
          last_completed_at: "2024-03-11T00:00:00",
          interval_days: 1,
          due_date: null,
          postponed_until: "2024-04-14",
          recurrence_type: "weekly",
          recurrence_day: 1,
        },
        today,
      );

      expect(normalizeToDay(result.nextDue).getDay()).toBe(1); // still a Monday
      expect(normalizeToDay(result.nextDue).getTime()).toBe(
        new Date("2024-04-15T00:00:00").getTime(),
      );
    });

    test("postpone window is exclusive: an occurrence exactly on today + X stays put", () => {
      // Next Mon 2024-03-18 with postpone 3 → window end is exactly 03-18. The
      // occurrence on the boundary is "back" and is not moved.
      const result = calculateTaskStatus(
        {
          is_recurring: 1,
          last_completed_at: "2024-03-11T00:00:00",
          interval_days: 1,
          due_date: null,
          postponed_until: "2024-03-18",
          recurrence_type: "weekly",
          recurrence_day: 1,
        },
        today,
      );

      expect(normalizeToDay(result.nextDue).getTime()).toBe(
        new Date("2024-03-18T00:00:00").getTime(),
      );
    });
  });

  describe("fixed-day tasks as time passes", () => {
    const weekly = {
      is_recurring: 1,
      interval_days: 1,
      due_date: null,
      recurrence_type: "weekly",
      recurrence_day: 1, // Monday
    };
    const nextDue = (task: Parameters<typeof calculateTaskStatus>[0]) =>
      toLocalDateString(calculateTaskStatus(task, today).nextDue);

    test("a postponed task comes due and then goes overdue", () => {
      const task = {
        ...weekly,
        last_completed_at: "2024-03-11T12:00:00",
        postponed_until: "2024-03-22",
      };

      expect(calculateTaskStatus(task, day("2024-03-24")).status).toBe("done");
      expect(calculateTaskStatus(task, day("2024-03-25")).status).toBe(
        "pending",
      );
      expect(calculateTaskStatus(task, day("2024-03-26")).status).toBe(
        "overdue",
      );
    });

    test("a missed first date goes overdue instead of rolling forward", () => {
      const task = {
        ...weekly,
        last_completed_at: null,
        created_at: "2024-03-15 12:00:00",
      };

      expect(calculateTaskStatus(task, day("2024-03-17")).status).toBe(
        "upcoming",
      );
      expect(calculateTaskStatus(task, day("2024-03-18")).status).toBe(
        "pending",
      );
      const missed = calculateTaskStatus(task, day("2024-03-19"));
      expect(missed.status).toBe("overdue");
      expect(toLocalDateString(missed.nextDue)).toBe("2024-03-18");
    });

    test("first due date moves to the first scheduled day on or after it", () => {
      expect(
        nextDue({
          ...weekly,
          last_completed_at: null,
          due_date: "2024-04-03",
        }),
      ).toBe("2024-04-08");
    });

    test("completed late: the next scheduled day stays due", () => {
      // Due Mon 03-11, done Fri 03-15, which is closer to Mon 03-18
      expect(
        nextDue({
          ...weekly,
          last_completed_at: "2024-03-15T12:00:00",
          last_due_on: "2024-03-11",
        }),
      ).toBe("2024-03-18");
    });

    test("completed late on a scheduled day: that day is covered too", () => {
      expect(
        nextDue({
          ...weekly,
          last_completed_at: "2024-03-18T12:00:00",
          last_due_on: "2024-03-11",
        }),
      ).toBe("2024-03-25");
    });

    test("completed early for the due day: moves on to the one after", () => {
      expect(
        nextDue({
          ...weekly,
          last_completed_at: "2024-03-16T12:00:00",
          last_due_on: "2024-03-18",
        }),
      ).toBe("2024-03-25");
    });

    test("done again right after the last due day: the next one stays due", () => {
      expect(
        nextDue({
          ...weekly,
          last_completed_at: "2024-03-12T12:00:00",
          last_due_on: "2024-03-18",
        }),
      ).toBe("2024-03-18");
    });

    test("completed late keeps the rhythm of an every-2-weeks task", () => {
      expect(
        nextDue({
          ...weekly,
          interval_days: 2,
          last_completed_at: "2024-03-15T12:00:00",
          last_due_on: "2024-03-11",
        }),
      ).toBe("2024-03-25");
    });

    test("completed late: a monthly task stays due on its next date", () => {
      expect(
        nextDue({
          ...weekly,
          recurrence_type: "monthly",
          last_completed_at: "2024-03-28T12:00:00",
          last_due_on: "2024-03-01",
        }),
      ).toBe("2024-04-01");
    });
  });

  describe("recurring tasks (monthly)", () => {
    test("never completed: due on this month's day if on/after today", () => {
      // The 20th of March is after Fri the 15th → due 2024-03-20.
      const result = calculateTaskStatus(
        {
          is_recurring: 1,
          last_completed_at: null,
          interval_days: 1,
          due_date: null,
          recurrence_type: "monthly",
          recurrence_day: 20,
        },
        today,
      );

      expect(result.status).toBe("upcoming");
      expect(normalizeToDay(result.nextDue).getTime()).toBe(
        new Date("2024-03-20T00:00:00").getTime(),
      );
    });

    test("never completed: rolls to next month when this month's day has passed", () => {
      // The 1st of March is before the 15th → due 2024-04-01.
      const result = calculateTaskStatus(
        {
          is_recurring: 1,
          last_completed_at: null,
          interval_days: 1,
          due_date: null,
          recurrence_type: "monthly",
          recurrence_day: 1,
        },
        today,
      );

      expect(normalizeToDay(result.nextDue).getTime()).toBe(
        new Date("2024-04-01T00:00:00").getTime(),
      );
    });

    test("completed near day-15: next is day-15 of next month", () => {
      // Monthly on the 15th. Completed 2024-03-15 → next 2024-04-15.
      const result = calculateTaskStatus(
        {
          is_recurring: 1,
          last_completed_at: "2024-03-15T00:00:00",
          interval_days: 1,
          due_date: null,
          recurrence_type: "monthly",
          recurrence_day: 15,
        },
        today,
      );

      expect(normalizeToDay(result.nextDue).getTime()).toBe(
        new Date("2024-04-15T00:00:00").getTime(),
      );
    });

    test("day-31 clamps to last day of a short month (Feb)", () => {
      // Monthly on the 31st. Completed Jan 31 2024 → next Feb, clamped to Feb 29
      // (2024 is a leap year).
      const result = calculateTaskStatus(
        {
          is_recurring: 1,
          last_completed_at: "2024-01-31T00:00:00",
          interval_days: 1,
          due_date: null,
          recurrence_type: "monthly",
          recurrence_day: 31,
        },
        new Date("2024-02-10T00:00:00"),
      );

      expect(normalizeToDay(result.nextDue).getTime()).toBe(
        new Date("2024-02-29T00:00:00").getTime(),
      );
    });

    test("day-31 clamps to 30 in a 30-day month", () => {
      // Monthly on the 31st. Completed Mar 31 2024 → next Apr, clamped to Apr 30.
      const result = calculateTaskStatus(
        {
          is_recurring: 1,
          last_completed_at: "2024-03-31T00:00:00",
          interval_days: 1,
          due_date: null,
          recurrence_type: "monthly",
          recurrence_day: 31,
        },
        new Date("2024-04-05T00:00:00"),
      );

      expect(normalizeToDay(result.nextDue).getTime()).toBe(
        new Date("2024-04-30T00:00:00").getTime(),
      );
    });

    test("multiplier N=3: advances three months", () => {
      // Every 3 months on the 1st. Completed 2024-03-01 → next 2024-06-01.
      const result = calculateTaskStatus(
        {
          is_recurring: 1,
          last_completed_at: "2024-03-01T00:00:00",
          interval_days: 3,
          due_date: null,
          recurrence_type: "monthly",
          recurrence_day: 1,
        },
        today,
      );

      expect(normalizeToDay(result.nextDue).getTime()).toBe(
        new Date("2024-06-01T00:00:00").getTime(),
      );
    });

    test("postpone advances a monthly task one whole month, staying on the day-of-month", () => {
      // Monthly on the 20th. Completed 2024-02-20 → next 2024-03-20, inside the
      // window [03-15, 03-25). Postpone advances one full month to 2024-04-20
      // (NOT a raw +10 → 03-30).
      const result = calculateTaskStatus(
        {
          is_recurring: 1,
          last_completed_at: "2024-02-20T00:00:00",
          interval_days: 1,
          due_date: null,
          postponed_until: "2024-03-25",
          recurrence_type: "monthly",
          recurrence_day: 20,
        },
        today,
      );

      expect(result.status).toBe("done");
      expect(normalizeToDay(result.nextDue).getDate()).toBe(20); // still the 20th
      expect(normalizeToDay(result.nextDue).getTime()).toBe(
        new Date("2024-04-20T00:00:00").getTime(),
      );
    });

    test("postpone leaves a monthly task untouched when its occurrence is past the window", () => {
      // Next 2024-03-20 is outside the window [03-15, 03-18). Unchanged.
      const result = calculateTaskStatus(
        {
          is_recurring: 1,
          last_completed_at: "2024-02-20T00:00:00",
          interval_days: 1,
          due_date: null,
          postponed_until: "2024-03-18",
          recurrence_type: "monthly",
          recurrence_day: 20,
        },
        today,
      );

      expect(normalizeToDay(result.nextDue).getTime()).toBe(
        new Date("2024-03-20T00:00:00").getTime(),
      );
    });

    test("postpone keeps day-31 clamping when advancing a whole month", () => {
      // Monthly on the 31st. Completed Jan 31 → next Feb 29 (clamped, leap year),
      // inside the window [01-20, 03-05). Advancing one month re-clamps day 31 to
      // March's length → 2024-03-31, not Feb 29 + 1 month of raw days.
      const result = calculateTaskStatus(
        {
          is_recurring: 1,
          last_completed_at: "2024-01-31T00:00:00",
          interval_days: 1,
          due_date: null,
          postponed_until: "2024-03-05",
          recurrence_type: "monthly",
          recurrence_day: 31,
        },
        new Date("2024-01-20T00:00:00"),
      );

      expect(normalizeToDay(result.nextDue).getTime()).toBe(
        new Date("2024-03-31T00:00:00").getTime(),
      );
    });
  });
});

describe("validateTaskData", () => {
  test("valid recurring task passes", () => {
    const result = validateTaskData({
      name: "Test Task",
      is_recurring: true,
      interval_days: 7,
    });

    expect(result.valid).toBe(true);
    expect(result.error).toBeUndefined();
  });

  test("valid non-recurring task passes", () => {
    const result = validateTaskData({
      name: "Test Task",
      is_recurring: false,
    });

    expect(result.valid).toBe(true);
  });

  test("missing name fails", () => {
    const result = validateTaskData({
      is_recurring: false,
    });

    expect(result.valid).toBe(false);
    expect(result.error).toBe("Name is required");
  });

  test("invalid due date fails", () => {
    for (const due_date of ["garbage", "2024-02-31", "2024-3-1"]) {
      expect(validateTaskData({ name: "T", due_date }).valid).toBe(false);
    }
    expect(validateTaskData({ name: "T", due_date: "2024-02-29" }).valid).toBe(
      true,
    );
  });

  test("empty name fails", () => {
    const result = validateTaskData({
      name: "",
      is_recurring: false,
    });

    expect(result.valid).toBe(false);
    expect(result.error).toBe("Name is required");
  });

  test("recurring task without interval fails", () => {
    const result = validateTaskData({
      name: "Test Task",
      is_recurring: true,
    });

    expect(result.valid).toBe(false);
    expect(result.error).toBe("Interval is required for recurring tasks");
  });

  test("valid weekly task passes", () => {
    const result = validateTaskData({
      name: "Trash",
      is_recurring: true,
      recurrence_type: "weekly",
      recurrence_day: 1,
      interval_days: 1,
    });

    expect(result.valid).toBe(true);
  });

  test("weekly task without a valid weekday fails", () => {
    const result = validateTaskData({
      name: "Trash",
      is_recurring: true,
      recurrence_type: "weekly",
      recurrence_day: null,
      interval_days: 1,
    });

    expect(result.valid).toBe(false);
    expect(result.error).toBe("A valid weekday is required for weekly tasks");
  });

  test("weekly task with out-of-range weekday fails", () => {
    const result = validateTaskData({
      name: "Trash",
      is_recurring: true,
      recurrence_type: "weekly",
      recurrence_day: 7,
      interval_days: 1,
    });

    expect(result.valid).toBe(false);
    expect(result.error).toBe("A valid weekday is required for weekly tasks");
  });

  test("valid monthly task passes", () => {
    const result = validateTaskData({
      name: "Rent",
      is_recurring: true,
      recurrence_type: "monthly",
      recurrence_day: 1,
      interval_days: 1,
    });

    expect(result.valid).toBe(true);
  });

  test("monthly task with day out of 1..31 fails", () => {
    const result = validateTaskData({
      name: "Rent",
      is_recurring: true,
      recurrence_type: "monthly",
      recurrence_day: 32,
      interval_days: 1,
    });

    expect(result.valid).toBe(false);
    expect(result.error).toBe(
      "A valid day of month is required for monthly tasks",
    );
  });

  test("day-anchored task with N < 1 fails", () => {
    const result = validateTaskData({
      name: "Trash",
      is_recurring: true,
      recurrence_type: "weekly",
      recurrence_day: 1,
      interval_days: 0,
    });

    expect(result.valid).toBe(false);
    expect(result.error).toBe("Repeat count must be at least 1");
  });
});

describe("task CRUD operations", () => {
  test("createTask inserts task into database", () => {
    const db = createTestDb();
    const userId = createTestUser(db);

    const taskId = createTask(
      userId,
      {
        name: "Test Task",
        notes: "Some notes",
        interval_days: 7,
        is_recurring: true,
      },
      db,
    );

    expect(taskId).toBeGreaterThan(0);

    const task = db
      .query<{ name: string; notes: string }, [number]>(
        "SELECT name, notes FROM tasks WHERE id = ?",
      )
      .get(taskId);

    expect(task?.name).toBe("Test Task");
    expect(task?.notes).toBe("Some notes");
  });

  test("getTaskById returns task for correct user", () => {
    const db = createTestDb();
    const userId = createTestUser(db);
    const taskId = createTestTask(db, userId);

    const task = getTaskById(taskId, userId, db);
    expect(task).not.toBeNull();
    expect(task?.id).toBe(taskId);
  });

  test("getTaskById returns null for wrong user", () => {
    const db = createTestDb();
    const userId1 = createTestUser(db, "user1");
    const userId2 = createTestUser(db, "user2");
    const taskId = createTestTask(db, userId1);

    const task = getTaskById(taskId, userId2, db);
    expect(task).toBeNull();
  });

  test("updateTask modifies existing task", () => {
    const db = createTestDb();
    const userId = createTestUser(db);
    const taskId = createTestTask(db, userId, { name: "Original Name" });

    updateTask(
      taskId,
      userId,
      {
        name: "Updated Name",
        notes: "Updated notes",
        interval_days: 14,
        is_recurring: true,
      },
      db,
    );

    const task = db
      .query<{ name: string; notes: string; interval_days: number }, [number]>(
        "SELECT name, notes, interval_days FROM tasks WHERE id = ?",
      )
      .get(taskId);

    expect(task?.name).toBe("Updated Name");
    expect(task?.notes).toBe("Updated notes");
    expect(task?.interval_days).toBe(14);
  });

  test("deleteTask removes task from database", () => {
    const db = createTestDb();
    const userId = createTestUser(db);
    const taskId = createTestTask(db, userId);

    deleteTask(taskId, userId, db);

    const task = db
      .query<{ id: number }, [number]>("SELECT id FROM tasks WHERE id = ?")
      .get(taskId);

    expect(task).toBeNull();
  });

  test("deleteTask does not affect other users' tasks", () => {
    const db = createTestDb();
    const userId1 = createTestUser(db, "user1");
    const userId2 = createTestUser(db, "user2");
    const taskId = createTestTask(db, userId1);

    // Try to delete task as wrong user
    deleteTask(taskId, userId2, db);

    // Task should still exist
    const task = db
      .query<{ id: number }, [number]>("SELECT id FROM tasks WHERE id = ?")
      .get(taskId);

    expect(task).not.toBeNull();
  });
});

describe("getTasksForUser", () => {
  test("returns tasks with calculated status", () => {
    const db = createTestDb();
    const userId = createTestUser(db);

    // Create a task completed yesterday
    createTestTask(db, userId, {
      name: "Completed Task",
      is_recurring: 1,
      interval_days: 7,
      last_completed_at: daysAgo(1),
    });

    const tasks = getTasksForUser(userId, db);

    expect(tasks).toHaveLength(1);
    expect(tasks[0].name).toBe("Completed Task");
    expect(tasks[0].status).toBe("done");
    expect(tasks[0].next_due).toBeDefined();
  });

  test("filters out completed non-recurring tasks", () => {
    const db = createTestDb();
    const userId = createTestUser(db);

    // Create a completed non-recurring task (should be filtered out)
    createTestTask(db, userId, {
      name: "Completed One-time Task",
      is_recurring: 0,
      last_completed_at: daysAgo(1),
    });

    // Create an incomplete non-recurring task (should be included)
    createTestTask(db, userId, {
      name: "Pending One-time Task",
      is_recurring: 0,
      last_completed_at: null,
    });

    const tasks = getTasksForUser(userId, db);

    expect(tasks).toHaveLength(1);
    expect(tasks[0].name).toBe("Pending One-time Task");
  });
});

describe("completeTask", () => {
  test("creates completion record", () => {
    const db = createTestDb();
    const userId = createTestUser(db);
    const taskId = createTestTask(db, userId);

    completeTask(taskId, { notes: "Done!" }, db);

    const completion = db
      .query<{ notes: string }, [number]>(
        "SELECT notes FROM task_completions WHERE task_id = ?",
      )
      .get(taskId);

    expect(completion?.notes).toBe("Done!");
  });

  test("updates task last_completed_at", () => {
    const db = createTestDb();
    const userId = createTestUser(db);
    const taskId = createTestTask(db, userId);

    completeTask(taskId, {}, db);

    const task = db
      .query<{ last_completed_at: string }, [number]>(
        "SELECT last_completed_at FROM tasks WHERE id = ?",
      )
      .get(taskId);

    expect(task?.last_completed_at).not.toBeNull();
  });

  test("uses provided completion date", () => {
    const db = createTestDb();
    const userId = createTestUser(db);
    const taskId = createTestTask(db, userId);

    const customDate = "2024-01-15T10:30:00.000Z";
    completeTask(taskId, { completed_at: customDate }, db);

    const task = db
      .query<{ last_completed_at: string }, [number]>(
        "SELECT last_completed_at FROM tasks WHERE id = ?",
      )
      .get(taskId);

    expect(task?.last_completed_at).toBe(customDate);
  });

  test("ends a postponement, and undoing the completion restores it", () => {
    const db = createTestDb();
    const userId = createTestUser(db);
    const until = toLocalDateString(addDays(new Date(), 10));
    const taskId = createTestTask(db, userId, { postponed_until: until });

    const completionId = completeTask(taskId, {}, db);
    expect(getTasksForUser(userId, db)[0].postponed_until).toBeNull();

    deleteHistoryEntry(completionId, taskId, db);
    const [task] = getTasksForUser(userId, db);
    expect(task.postponed_until).toBe(until);
    expect(task.last_completed_at).toBeNull();
    expect(task.status).toBe("upcoming");
  });

  test("records which due date a late completion was for", () => {
    const db = createTestDb();
    const userId = createTestUser(db);
    const lastWeek = addDays(normalizeToDay(new Date()), -4);
    const taskId = createTestTask(db, userId, {
      recurrence_type: "weekly",
      recurrence_day: lastWeek.getDay(),
      interval_days: 1,
      created_at: `${toLocalDateString(lastWeek)} 12:00:00`,
    });

    completeTask(taskId, {}, db);

    const [task] = getTasksForUser(userId, db);
    expect(task.last_due_on).toBe(toLocalDateString(lastWeek));
    // Four days late is closer to the next occurrence, which must stay due
    expect(toLocalDateString(new Date(task.next_due))).toBe(
      toLocalDateString(addDays(lastWeek, 7)),
    );
  });

  test("logging an older completion leaves the schedule alone", () => {
    const db = createTestDb();
    const userId = createTestUser(db);
    const taskId = createTestTask(db, userId);
    completeTask(taskId, {}, db);
    const [before] = getTasksForUser(userId, db);

    const olderId = completeTask(taskId, { completed_at: daysAgo(60) }, db);
    expect(getTasksForUser(userId, db)[0]).toEqual(before);

    deleteHistoryEntry(olderId, taskId, db);
    expect(getTasksForUser(userId, db)[0]).toEqual(before);
  });

  test("undoing a one-time task brings it back", () => {
    const db = createTestDb();
    const userId = createTestUser(db);
    const taskId = createTestTask(db, userId, { is_recurring: 0 });

    const completionId = completeTask(taskId, {}, db);
    expect(getTasksForUser(userId, db)).toHaveLength(0);

    deleteHistoryEntry(completionId, taskId, db);
    expect(getTasksForUser(userId, db)).toHaveLength(1);
  });

  test("a member deleted in another tab is stored as nobody", () => {
    const db = createTestDb();
    const userId = createTestUser(db);
    const taskId = createTestTask(db, userId);

    completeTask(taskId, { completed_by_member_id: 999 }, db);

    expect(
      db.query("SELECT completed_by_member_id FROM task_completions").get(),
    ).toEqual({ completed_by_member_id: null });
  });
});

describe("validateCompletionDate", () => {
  test("accepts no date, today and past dates", () => {
    for (const date of [undefined, null, "", daysAgo(0), "2024-01-15"]) {
      expect(validateCompletionDate(date).valid).toBe(true);
    }
  });

  test("rejects garbage and future dates", () => {
    for (const date of ["garbage", 5, daysFromNow(3)]) {
      expect(validateCompletionDate(date).valid).toBe(false);
    }
  });
});

describe("editing a task", () => {
  test("renaming keeps the postponement and start date", () => {
    const db = createTestDb();
    const userId = createTestUser(db);
    const taskId = createTestTask(db, userId, {
      postponed_until: "2099-01-01",
      created_at: "2024-01-01 12:00:00",
    });

    updateTask(taskId, userId, { name: "New", interval_days: 7 }, db);

    const [task] = getTasksForUser(userId, db);
    expect(task.name).toBe("New");
    expect(task.postponed_until).toBe("2099-01-01");
    expect(task.starts_on).toBeNull();
  });

  test("a new schedule starts today for a never-completed task", () => {
    const db = createTestDb();
    const userId = createTestUser(db);
    const taskId = createTestTask(db, userId, {
      created_at: "2024-01-01 12:00:00",
    });

    updateTask(taskId, userId, { name: "T", interval_days: 3 }, db);

    expect(getTasksForUser(userId, db)[0].status).toBe("pending");
  });

  test("a new first due date replaces a postponement", () => {
    const db = createTestDb();
    const userId = createTestUser(db);
    const taskId = createTestTask(db, userId, {
      postponed_until: "2099-01-01",
    });

    const due = toLocalDateString(addDays(new Date(), 2));
    updateTask(
      taskId,
      userId,
      { name: "T", interval_days: 7, due_date: due },
      db,
    );

    const [task] = getTasksForUser(userId, db);
    expect(toLocalDateString(new Date(task.next_due))).toBe(due);
  });

  test("deleting a category or member clears it from tasks", () => {
    const db = createTestDb();
    const userId = createTestUser(db);
    const categoryId = createTestCategory(db, userId);
    const memberId = createTestMember(db, userId);
    createTestTask(db, userId, {
      category_id: categoryId,
      assigned_member_id: memberId,
    });

    deleteCategory(categoryId, userId, db);
    deleteMember(memberId, userId, db);

    const [task] = getTasksForUser(userId, db);
    expect(task.category_id).toBeNull();
    expect(task.assigned_member_id).toBeNull();
  });

  test("deleting a task deletes its history", () => {
    const db = createTestDb();
    const userId = createTestUser(db);
    const taskId = createTestTask(db, userId);
    completeTask(taskId, {}, db);

    deleteTask(taskId, userId, db);

    expect(db.query("SELECT id FROM task_completions").all()).toEqual([]);
  });

  test("saving with a category that was just deleted still works", () => {
    const db = createTestDb();
    const userId = createTestUser(db);

    createTask(userId, { name: "T", interval_days: 7, category_id: 999 }, db);

    expect(getTasksForUser(userId, db)[0].category_id).toBeNull();
  });
});

describe("switching a completed task between recurring and one-time", () => {
  const recurring = { name: "T", interval_days: 7, is_recurring: true };
  const oneTime = { name: "T", is_recurring: false };

  function createCompletedTask() {
    const db = createTestDb();
    const userId = createTestUser(db);
    const taskId = createTask(userId, recurring, db);
    const olderId = completeTask(taskId, { completed_at: daysAgo(9) }, db);
    completeTask(taskId, { completed_at: daysAgo(2) }, db);
    return { db, userId, taskId, olderId };
  }

  test("the one-time task stays visible until it is completed", () => {
    const { db, userId, taskId, olderId } = createCompletedTask();

    updateTask(taskId, userId, oneTime, db);
    expect(getTasksForUser(userId, db)[0]?.status).toBe("upcoming");

    // Neither saving again nor deleting an old entry may finish it
    updateTask(taskId, userId, oneTime, db);
    deleteHistoryEntry(olderId, taskId, db);
    expect(getTasksForUser(userId, db)).toHaveLength(1);

    const completionId = completeTask(taskId, {}, db);
    expect(getTasksForUser(userId, db)).toHaveLength(0);

    deleteHistoryEntry(completionId, taskId, db);
    expect(getTasksForUser(userId, db)).toHaveLength(1);
  });

  test("switching back restores the schedule", () => {
    const { db, userId, taskId } = createCompletedTask();
    const [before] = getTasksForUser(userId, db);

    updateTask(taskId, userId, oneTime, db);
    updateTask(taskId, userId, recurring, db);

    const [after] = getTasksForUser(userId, db);
    expect(after.next_due).toBe(before.next_due);
    expect(after.status).toBe("done");
  });
});

describe("postponeAllRecurringTasks", () => {
  const today = day("2024-03-15"); // Friday
  const postponedUntil = (db: ReturnType<typeof createTestDb>, id: number) =>
    db
      .query<{ postponed_until: string | null }, [number]>(
        "SELECT postponed_until FROM tasks WHERE id = ?",
      )
      .get(id)?.postponed_until;

  test("postpones only recurring tasks of that user", () => {
    const db = createTestDb();
    const userId = createTestUser(db, "owner");
    const otherUserId = createTestUser(db, "other");
    const recurringId = createTestTask(db, userId);
    const oneTimeId = createTestTask(db, userId, { is_recurring: 0 });
    const otherUserTaskId = createTestTask(db, otherUserId);

    expect(postponeAllRecurringTasks(userId, 7, db)).toBe(1);

    expect(postponedUntil(db, recurringId)).not.toBeNull();
    expect(postponedUntil(db, oneTimeId)).toBeNull();
    expect(postponedUntil(db, otherUserTaskId)).toBeNull();
  });

  test("is cumulative across calls", () => {
    const db = createTestDb();
    const userId = createTestUser(db);
    const last_completed_at = "2024-03-11T12:00:00.000Z";
    const interval = createTestTask(db, userId, { last_completed_at });
    const weekly = createTestTask(db, userId, {
      last_completed_at,
      recurrence_type: "weekly",
      recurrence_day: 1,
      interval_days: 1,
    });

    postponeAllRecurringTasks(userId, 7, db, today);
    postponeAllRecurringTasks(userId, 3, db, today);

    // Due 03-18, plus 10 days
    expect(postponedUntil(db, interval)).toBe("2024-03-28");
    // Skips the occurrences in the 10 days from today
    expect(postponedUntil(db, weekly)).toBe("2024-03-25");
  });

  test("counts from today for a never-completed task that is overdue", () => {
    const db = createTestDb();
    const userId = createTestUser(db);
    const id = createTestTask(db, userId, {
      created_at: "2024-01-01 12:00:00",
    });

    postponeAllRecurringTasks(userId, 7, db, today);

    expect(postponedUntil(db, id)).toBe("2024-03-22");
  });
});
