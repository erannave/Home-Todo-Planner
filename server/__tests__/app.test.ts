import { afterEach, beforeEach, describe, expect, test } from "bun:test";

// public/app.js is a plain browser script, so evaluate it to get at app()
const source = await Bun.file(
  new URL("../../public/app.js", import.meta.url),
).text();
const createApp = new Function("window", `${source}; return app();`);

const realFetch = globalThis.fetch;
let writes: { url: string; method: string; body: Record<string, unknown> }[];

beforeEach(() => {
  writes = [];
  globalThis.fetch = (async (url: string, init?: RequestInit) => {
    await Bun.sleep(1);
    if (!init?.method) return Response.json([]);
    writes.push({
      url,
      method: init.method,
      body: init.body ? JSON.parse(String(init.body)) : {},
    });
    return Response.json({ id: 1, completion_id: 42 });
  }) as typeof fetch;
});

afterEach(() => {
  globalThis.fetch = realFetch;
});

describe("saving", () => {
  test("a double click on Confirm completes the task once", async () => {
    const app = createApp({});
    app.completingTaskId = 5;
    const click = () => app.saveOnce(() => app.completeTask(5));

    await Promise.all([click(), click()]);
    await click(); // After the first one has finished

    expect(writes.map((w) => w.url)).toEqual(["/api/tasks/5/complete"]);
  });

  test("a double submit postpones once", async () => {
    const app = createApp({});
    app.openPostponeModal();
    const submit = () => app.saveOnce(() => app.postponeAllTasks());

    await Promise.all([submit(), submit()]);
    await submit();

    expect(writes).toHaveLength(1);
  });

  test("Undo deletes the new history entry", async () => {
    const app = createApp({});
    app.completingTaskId = 5;
    await app.completeTask(5);
    await app.undoCompletion();

    expect(writes[1]).toMatchObject({
      url: "/api/history/42",
      method: "DELETE",
    });
  });
});

describe("recurrence day", () => {
  test("switching a monthly task to weekly sends a weekday", async () => {
    const app = createApp({});
    app.editTask({
      id: 1,
      name: "T",
      is_recurring: 1,
      interval_days: 1,
      recurrence_type: "monthly",
      recurrence_day: 15,
    });
    app.taskForm.recurrence_type = "weekly";
    await app.saveTask();

    expect(writes[0].body.recurrence_day).toBe(1);
  });

  test("Sunday is sent as 0", async () => {
    const app = createApp({});
    app.openTaskModal();
    app.taskForm.recurrence_type = "weekly";
    app.taskForm.recurrence_weekday = 0;
    await app.saveTask();

    expect(writes[0].body.recurrence_day).toBe(0);
  });
});
