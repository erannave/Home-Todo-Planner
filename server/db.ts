import { Database } from "bun:sqlite";
import { mkdirSync } from "node:fs";
import { dirname } from "node:path";
import { initSchema } from "./schema";

const databasePath = process.env.DATABASE_PATH || "./data/chores.db";
mkdirSync(dirname(databasePath), { recursive: true });
const db = new Database(databasePath, { create: true });
db.exec("PRAGMA journal_mode = WAL;");
initSchema(db);

export { db };
