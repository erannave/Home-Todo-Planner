import { Database } from "bun:sqlite";
import { initSchema } from "../schema";

/**
 * Create an in-memory SQLite database with the production schema.
 * Each test can get a fresh database instance for isolation.
 */
export function createTestDb(): Database {
  const db = new Database(":memory:");
  initSchema(db);
  return db;
}
