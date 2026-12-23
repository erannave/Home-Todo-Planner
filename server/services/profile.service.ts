import type { Database } from "bun:sqlite";
import { MAIN_USER } from "../config";
import { db as defaultDb } from "../db";

const DEFAULT_USERNAME = "main";

/**
 * Find the one user whose data the app shows, creating it in an empty database.
 * Throws rather than guessing when the choice is ambiguous, because new data
 * would otherwise be written to the wrong profile.
 */
export function resolveMainUser(
  mainUser: string | undefined = MAIN_USER,
  db: Database = defaultDb,
): number {
  const username = mainUser?.trim().toLowerCase();
  const users = db
    .query<{ id: number; username: string }, []>(
      "SELECT id, username FROM users ORDER BY id",
    )
    .all();

  if (users.length === 0) {
    // password_hash is a NOT NULL leftover from when the app had logins
    const result = db.run(
      "INSERT INTO users (username, password_hash) VALUES (?, '')",
      [username || DEFAULT_USERNAME],
    );
    return Number(result.lastInsertRowid);
  }

  const usernames = users.map((u) => u.username).join(", ");

  if (username) {
    const user = users.find((u) => u.username === username);
    if (!user) {
      throw new Error(
        `MAIN_USER "${username}" does not exist. Existing users: ${usernames}`,
      );
    }
    return user.id;
  }

  const [onlyUser, ...others] = users;
  if (!onlyUser || others.length > 0) {
    throw new Error(
      `The database has several users. Set MAIN_USER to the one to open: ${usernames}`,
    );
  }
  return onlyUser.id;
}
