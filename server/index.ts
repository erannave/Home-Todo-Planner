import { serveStatic } from "@hono/bun";
import { Hono } from "hono";
import { csrf } from "hono/csrf";
import { PORT } from "./config";
import {
  createCategory,
  deleteCategory,
  getCategoriesForUser,
  updateCategory,
} from "./services/category.service";
import {
  clearHistoryForUser,
  deleteHistoryEntry,
  getHistoryEntry,
  getHistoryForUser,
} from "./services/history.service";
import {
  getDayOfWeekStats,
  getTaskHealthStats,
  getWeeklyStats,
} from "./services/history-stats.service";
import {
  createMember,
  deleteMember,
  getMembersForUser,
  updateMember,
} from "./services/member.service";
import { resolveMainUser } from "./services/profile.service";
import {
  type CompleteTaskData,
  type CreateTaskData,
  completeTask,
  createTask,
  deleteTask,
  getTaskById,
  getTasksForUser,
  postponeAllRecurringTasks,
  updateTask,
  validateCompletionDate,
  validateTaskData,
} from "./services/task.service";

const app = new Hono();

// There is no login, so other websites must not be able to write to the API
app.use("/api/*", csrf());

function getMainUserIdOrExit(): number {
  try {
    return resolveMainUser();
  } catch (error) {
    console.error(error instanceof Error ? error.message : error);
    process.exit(1);
  }
}

const userId = getMainUserIdOrExit();

// Health check endpoint
app.get("/api/health", (c) => {
  return c.json({ status: "ok", timestamp: new Date().toISOString() });
});

// Tasks routes
app.get("/api/tasks", async (c) => {
  const tasks = getTasksForUser(userId);
  return c.json(tasks);
});

app.post("/api/tasks", async (c) => {
  const data = await c.req.json<CreateTaskData>();
  const validation = validateTaskData(data);
  if (!validation.valid) {
    return c.json({ error: validation.error }, 400);
  }

  const id = createTask(userId, data);
  return c.json({ id });
});

app.post("/api/tasks/postpone-all", async (c) => {
  const { days } = await c.req.json<{ days: number }>();
  if (!Number.isInteger(days) || days < 1) {
    return c.json({ error: "days must be an integer >= 1" }, 400);
  }

  const count = postponeAllRecurringTasks(userId, days);
  return c.json({ success: true, count });
});

app.put("/api/tasks/:id", async (c) => {
  const id = Number(c.req.param("id"));
  const data = await c.req.json<CreateTaskData>();

  const validation = validateTaskData(data);
  if (!validation.valid) {
    return c.json({ error: validation.error }, 400);
  }

  updateTask(id, userId, data);
  return c.json({ success: true });
});

app.delete("/api/tasks/:id", async (c) => {
  const id = Number(c.req.param("id"));
  deleteTask(id, userId);
  return c.json({ success: true });
});

app.post("/api/tasks/:id/complete", async (c) => {
  const id = Number(c.req.param("id"));

  // Verify task belongs to user
  const task = getTaskById(id, userId);
  if (!task) {
    return c.json({ error: "Task not found" }, 404);
  }

  const data = await c.req.json<CompleteTaskData>();
  const validation = validateCompletionDate(data.completed_at);
  if (!validation.valid) {
    return c.json({ error: validation.error }, 400);
  }

  const completionId = completeTask(id, data);
  return c.json({ success: true, completion_id: completionId });
});

// Completion history
app.get("/api/history", async (c) => {
  const history = getHistoryForUser(userId);
  return c.json(history);
});

app.delete("/api/history/:id", async (c) => {
  const id = Number(c.req.param("id"));

  const entry = getHistoryEntry(id, userId);
  if (!entry) {
    return c.json({ error: "History entry not found" }, 404);
  }

  deleteHistoryEntry(id, entry.task_id);
  return c.json({ success: true });
});

app.delete("/api/history", async (c) => {
  clearHistoryForUser(userId);
  return c.json({ success: true });
});

// History stats routes
app.get("/api/history/stats/weekly", async (c) => {
  const weeks = getWeeklyStats(userId);
  return c.json({ weeks });
});

app.get("/api/history/stats/day-of-week", async (c) => {
  const days = getDayOfWeekStats(userId);
  return c.json({ days });
});

app.get("/api/history/stats/task-health", async (c) => {
  const health = getTaskHealthStats(userId);
  return c.json({ health });
});

// Members routes
app.get("/api/members", async (c) => {
  const members = getMembersForUser(userId);
  return c.json(members);
});

app.post("/api/members", async (c) => {
  const { name } = await c.req.json<{ name: string }>();
  if (!name) return c.json({ error: "Name is required" }, 400);

  const id = createMember(userId, name);
  return c.json({ id });
});

app.put("/api/members/:id", async (c) => {
  const id = Number(c.req.param("id"));
  const { name } = await c.req.json<{ name: string }>();

  updateMember(id, userId, name);
  return c.json({ success: true });
});

app.delete("/api/members/:id", async (c) => {
  const id = Number(c.req.param("id"));
  deleteMember(id, userId);
  return c.json({ success: true });
});

// Categories routes
app.get("/api/categories", async (c) => {
  const categories = getCategoriesForUser(userId);
  return c.json(categories);
});

app.post("/api/categories", async (c) => {
  const { name, color } = await c.req.json<{ name: string; color: string }>();
  if (!name) return c.json({ error: "Name is required" }, 400);

  const id = createCategory(userId, name, color);
  return c.json({ id });
});

app.put("/api/categories/:id", async (c) => {
  const id = Number(c.req.param("id"));
  const { name, color } = await c.req.json<{ name: string; color: string }>();

  updateCategory(id, userId, name, color);
  return c.json({ success: true });
});

app.delete("/api/categories/:id", async (c) => {
  const id = Number(c.req.param("id"));
  deleteCategory(id, userId);
  return c.json({ success: true });
});

// Serve static files from public directory
app.use("/*", serveStatic({ root: "./public" }));

// Fallback to index.html for SPA routing
app.get("*", serveStatic({ path: "./public/index.html" }));

console.log(`Server running on http://localhost:${PORT}`);

export default {
  port: PORT,
  fetch: app.fetch,
};
