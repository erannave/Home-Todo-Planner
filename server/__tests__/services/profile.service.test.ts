import { describe, expect, test } from "bun:test";
import { resolveMainUser } from "../../services/profile.service";
import { createTestUser } from "../fixtures";
import { createTestDb } from "../setup";

describe("resolveMainUser", () => {
  test("creates one profile in an empty database and reuses it", () => {
    const db = createTestDb();
    const id = resolveMainUser("", db);

    expect(resolveMainUser("", db)).toBe(id);
    expect(db.query("SELECT username FROM users").all()).toEqual([
      { username: "main" },
    ]);
  });

  test("names the new profile after MAIN_USER", () => {
    const db = createTestDb();
    resolveMainUser("Alice", db);

    expect(db.query("SELECT username FROM users").all()).toEqual([
      { username: "alice" },
    ]);
  });

  test("uses the only existing user without configuration", () => {
    const db = createTestDb();
    const id = createTestUser(db, "alice");

    expect(resolveMainUser("", db)).toBe(id);
  });

  test("selects the configured user, ignoring case and whitespace", () => {
    const db = createTestDb();
    createTestUser(db, "alice");
    const bob = createTestUser(db, "bob");

    expect(resolveMainUser(" Bob ", db)).toBe(bob);
  });

  test("refuses to guess between several users", () => {
    const db = createTestDb();
    createTestUser(db, "alice");
    createTestUser(db, "bob");

    expect(() => resolveMainUser(" ", db)).toThrow("alice, bob");
  });

  test("rejects an unknown user without creating it", () => {
    const db = createTestDb();
    createTestUser(db, "alice");

    expect(() => resolveMainUser("bob", db)).toThrow("does not exist");
    expect(db.query("SELECT id FROM users").all()).toHaveLength(1);
  });
});
