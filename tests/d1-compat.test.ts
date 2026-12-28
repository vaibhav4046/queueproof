import { existsSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { resetStorageCache, resolveStorage } from "../lib/server/d1-compat";

/**
 * Tests for the D1-compatible storage facade.
 *
 * This layer is what every API route and the whole MCP surface now sit on, so its
 * semantics have to match the Cloudflare D1 contract the callers were written against —
 * in particular that bind() returns a new statement rather than mutating, that first()
 * yields null (not undefined, not a throw) on no rows, and that batch() is atomic.
 */

function sqliteStorage() {
  resetStorageCache();
  // ":memory:" gives each test a private database with no filesystem side effects.
  const resolved = resolveStorage({ QUEUEPROOF_SQLITE_PATH: ":memory:" });
  if (!resolved.database) throw new Error(`storage unavailable: ${resolved.detail}`);
  return resolved;
}

afterEach(() => {
  vi.unstubAllGlobals();
  resetStorageCache();
});

describe("resolveStorage", () => {
  beforeEach(() => resetStorageCache());

  it("selects the sqlite backend from QUEUEPROOF_SQLITE_PATH", () => {
    const resolved = resolveStorage({ QUEUEPROOF_SQLITE_PATH: ":memory:" });
    expect(resolved.backend).toBe("sqlite");
    expect(resolved.database).not.toBeNull();
  });

  it("prefers hosted libSQL over a local file so production cannot silently go ephemeral", () => {
    const resolved = resolveStorage({
      TURSO_DATABASE_URL: "libsql://example.turso.io",
      TURSO_AUTH_TOKEN: "token-value",
      QUEUEPROOF_SQLITE_PATH: ":memory:",
    });
    expect(resolved.backend).toBe("libsql");
  });

  it("only uses ephemeral storage when explicitly opted in", () => {
    // Never automatic: silently degrading persistence is worse than refusing to start.
    expect(resolveStorage({}).backend).toBe("none");
    resetStorageCache();
    expect(resolveStorage({ QUEUEPROOF_ALLOW_EPHEMERAL_STORAGE: "false" }).backend).toBe("none");
  });

  it("labels opted-in instance storage as ephemeral and says so in the detail", () => {
    const resolved = resolveStorage({ QUEUEPROOF_ALLOW_EPHEMERAL_STORAGE: "true" });
    expect(resolved.backend).toBe("ephemeral");
    expect(resolved.database).not.toBeNull();
    expect(resolved.detail).toMatch(/lost on cold start/i);
  });

  it("prefers an explicit sqlite path over the ephemeral fallback", () => {
    const resolved = resolveStorage({
      QUEUEPROOF_SQLITE_PATH: ":memory:",
      QUEUEPROOF_ALLOW_EPHEMERAL_STORAGE: "true",
    });
    expect(resolved.backend).toBe("sqlite");
  });

  it("prefers hosted libSQL over the ephemeral fallback", () => {
    const resolved = resolveStorage({
      TURSO_DATABASE_URL: "libsql://example.turso.io",
      TURSO_AUTH_TOKEN: "token-value",
      QUEUEPROOF_ALLOW_EPHEMERAL_STORAGE: "true",
    });
    expect(resolved.backend).toBe("libsql");
  });

  it("reports no storage, with remediation, when nothing is configured", () => {
    const resolved = resolveStorage({});
    expect(resolved.backend).toBe("none");
    expect(resolved.database).toBeNull();
    expect(resolved.detail).toMatch(/TURSO_DATABASE_URL|QUEUEPROOF_SQLITE_PATH/);
  });

  it("never places a credential in the diagnostic detail string", () => {
    const resolved = resolveStorage({
      TURSO_DATABASE_URL: "libsql://example.turso.io",
      TURSO_AUTH_TOKEN: "super-secret-token-value",
    });
    expect(resolved.detail).not.toContain("super-secret-token-value");
  });
});

describe("resolveStorage on a fresh clone", () => {
  let root = "";
  beforeEach(() => {
    resetStorageCache();
    root = mkdtempSync(join(tmpdir(), "qp-storage-"));
  });
  afterEach(() => rmSync(root, { recursive: true, force: true }));

  it("creates the missing folder for the SQLite file", async () => {
    // .env.example points at .data/queueproof.db, and .data is not in git.
    const path = join(root, ".data", "nested", "queueproof.db");
    const resolved = resolveStorage({ QUEUEPROOF_SQLITE_PATH: path });
    expect(resolved.backend).toBe("sqlite");
    await resolved.database!.prepare("CREATE TABLE t (id TEXT)").run();
    expect(existsSync(path)).toBe(true);
  });

  it("reports no storage, without the path, when the folder cannot be created", () => {
    // A file where the folder should be.
    writeFileSync(join(root, "blocker"), "");
    const resolved = resolveStorage({ QUEUEPROOF_SQLITE_PATH: join(root, "blocker", "queueproof.db") });
    expect(resolved.backend).toBe("none");
    expect(resolved.database).toBeNull();
    expect(resolved.detail).toContain("QUEUEPROOF_SQLITE_PATH");
    expect(resolved.detail).not.toContain(root);
  });
});

describe("CompatDatabase (sqlite backend)", () => {
  it("round-trips a write and a read", async () => {
    const db = sqliteStorage().database!;
    await db.prepare("CREATE TABLE t (id TEXT PRIMARY KEY, n INTEGER, f REAL, s TEXT)").run();
    await db.prepare("INSERT INTO t (id, n, f, s) VALUES (?, ?, ?, ?)").bind("a", 42, 1.5, "hi").run();

    const row = await db.prepare("SELECT * FROM t WHERE id = ?").bind("a").first<{
      id: string;
      n: number;
      f: number;
      s: string;
    }>();
    expect(row).toEqual({ id: "a", n: 42, f: 1.5, s: "hi" });
  });

  it("returns null rather than throwing when no row matches", async () => {
    const db = sqliteStorage().database!;
    await db.prepare("CREATE TABLE t (id TEXT PRIMARY KEY)").run();
    expect(await db.prepare("SELECT * FROM t WHERE id = ?").bind("missing").first()).toBeNull();
  });

  it("supports first(column) as well as first()", async () => {
    const db = sqliteStorage().database!;
    await db.prepare("CREATE TABLE t (id TEXT PRIMARY KEY, name TEXT)").run();
    await db.prepare("INSERT INTO t VALUES (?, ?)").bind("a", "Helios").run();
    expect(await db.prepare("SELECT * FROM t WHERE id = ?").bind("a").first<string>("name")).toBe(
      "Helios",
    );
  });

  it("returns every row from all(), in query order", async () => {
    const db = sqliteStorage().database!;
    await db.prepare("CREATE TABLE t (id TEXT PRIMARY KEY)").run();
    await db.prepare("INSERT INTO t VALUES ('b')").run();
    await db.prepare("INSERT INTO t VALUES ('a')").run();

    const result = await db.prepare("SELECT id FROM t ORDER BY id ASC").all<{ id: string }>();
    expect(result.success).toBe(true);
    expect(result.results.map((row) => row.id)).toEqual(["a", "b"]);
  });

  it("returns an empty result set rather than null when nothing matches", async () => {
    const db = sqliteStorage().database!;
    await db.prepare("CREATE TABLE t (id TEXT PRIMARY KEY)").run();
    const result = await db.prepare("SELECT id FROM t").all();
    expect(result.results).toEqual([]);
  });

  it("treats bind() as returning a new statement, never mutating the prepared one", async () => {
    const db = sqliteStorage().database!;
    await db.prepare("CREATE TABLE t (id TEXT PRIMARY KEY)").run();
    await db.prepare("INSERT INTO t VALUES ('a')").run();
    await db.prepare("INSERT INTO t VALUES ('b')").run();

    // Reusing one prepared statement for two different bindings is a D1 idiom; if bind
    // mutated in place, the second call would observe the first call's arguments.
    const statement = db.prepare("SELECT id FROM t WHERE id = ?");
    const first = await statement.bind("a").first<{ id: string }>();
    const second = await statement.bind("b").first<{ id: string }>();
    expect(first?.id).toBe("a");
    expect(second?.id).toBe("b");
  });

  it("round-trips null and boolean bindings the way SQLite stores them", async () => {
    const db = sqliteStorage().database!;
    await db.prepare("CREATE TABLE t (id TEXT PRIMARY KEY, maybe TEXT, flag INTEGER)").run();
    await db.prepare("INSERT INTO t VALUES (?, ?, ?)").bind("a", null, true).run();

    const row = await db.prepare("SELECT * FROM t").first<{ maybe: null; flag: number }>();
    expect(row?.maybe).toBeNull();
    // node:sqlite rejects raw booleans, so the adapter normalises them to 0/1.
    expect(row?.flag).toBe(1);
  });

  it("reports the number of rows a write changed", async () => {
    const db = sqliteStorage().database!;
    await db.prepare("CREATE TABLE t (id TEXT PRIMARY KEY)").run();
    await db.prepare("INSERT INTO t VALUES ('a')").run();
    await db.prepare("INSERT INTO t VALUES ('b')").run();
    const deleted = await db.prepare("DELETE FROM t").run();
    expect(deleted.meta.changes).toBe(2);
  });

  it("applies every statement in a batch", async () => {
    const db = sqliteStorage().database!;
    await db.prepare("CREATE TABLE t (id TEXT PRIMARY KEY)").run();
    await db.batch([
      db.prepare("INSERT INTO t VALUES (?)").bind("a"),
      db.prepare("INSERT INTO t VALUES (?)").bind("b"),
    ]);
    const result = await db.prepare("SELECT id FROM t ORDER BY id").all<{ id: string }>();
    expect(result.results.map((row) => row.id)).toEqual(["a", "b"]);
  });

  it("rolls the whole batch back when one statement fails", async () => {
    const db = sqliteStorage().database!;
    await db.prepare("CREATE TABLE t (id TEXT PRIMARY KEY)").run();
    await db.prepare("INSERT INTO t VALUES ('existing')").run();

    // The second insert violates the primary key. D1 batches are atomic, so the first
    // insert must not survive - a partially applied batch would leave, for example, a
    // workspace row with no owning membership row.
    await expect(
      db.batch([
        db.prepare("INSERT INTO t VALUES (?)").bind("fresh"),
        db.prepare("INSERT INTO t VALUES (?)").bind("existing"),
      ]),
    ).rejects.toThrow();

    const survivor = await db.prepare("SELECT id FROM t WHERE id = ?").bind("fresh").first();
    expect(survivor).toBeNull();
  });

  it("keeps SQLite-only syntax working, which is why the D1 shape was preserved", async () => {
    const db = sqliteStorage().database!;
    await db.prepare("CREATE TABLE t (id TEXT PRIMARY KEY, created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP)").run();
    await db.prepare("INSERT INTO t (id) VALUES ('a')").run();
    // INSERT OR IGNORE is used verbatim in lib/server/store.ts and has no Postgres
    // equivalent; a dialect change would have silently broken workspace creation.
    await db.prepare("INSERT OR IGNORE INTO t (id) VALUES ('a')").run();

    const rows = await db.prepare("SELECT id, created_at FROM t").all<{ created_at: string }>();
    expect(rows.results).toHaveLength(1);
    expect(rows.results[0].created_at).toBeTruthy();
  });
});


describe("CompatDatabase (libSQL Hrana transaction protocol)", () => {
  it("skips COMMIT and runs ROLLBACK when a middle write fails", async () => {
    type Condition = {
      type: "ok" | "error" | "not" | "and" | "or" | "is_autocommit";
      step?: number;
      cond?: Condition;
      conds?: Condition[];
    };
    type Step = { condition?: Condition; stmt: { sql: string } };
    type StepResult = {
      cols: Array<{ name: string }>;
      rows: unknown[][];
      affected_row_count: number;
      last_insert_rowid: string;
    };
    const result = (): StepResult => ({
      cols: [],
      rows: [],
      affected_row_count: 1,
      last_insert_rowid: "0",
    });
    const executed: string[] = [];

    const fetchMock = vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
      expect(String(input)).toMatch(/\/v3\/pipeline$/);
      const requestBody = JSON.parse(String(init?.body)) as {
        requests: Array<{ type: string; batch?: { steps: Step[] } }>;
      };
      expect(requestBody.requests.map((request) => request.type)).toEqual(["batch", "close"]);
      const steps = requestBody.requests[0].batch?.steps;
      if (!steps) throw new Error("Mock expected a Hrana batch request.");

      const stepResults: Array<StepResult | null> = [];
      const stepErrors: Array<{ message: string } | null> = [];
      let inTransaction = false;
      const conditionEnabled = (condition: Condition): boolean => {
        if (condition.type === "ok") return stepResults[condition.step!] !== null;
        if (condition.type === "error") return stepErrors[condition.step!] !== null;
        if (condition.type === "not") return !conditionEnabled(condition.cond!);
        if (condition.type === "and") return condition.conds!.every(conditionEnabled);
        if (condition.type === "or") return condition.conds!.some(conditionEnabled);
        if (condition.type === "is_autocommit") return !inTransaction;
        throw new Error("Unknown mock Hrana condition.");
      };

      for (const step of steps) {
        if (step.condition && !conditionEnabled(step.condition)) {
          stepResults.push(null);
          stepErrors.push(null);
          continue;
        }
        const sql = step.stmt.sql;
        executed.push(sql);
        if (sql === "FAIL MIDDLE") {
          stepResults.push(null);
          stepErrors.push({ message: "middle write failed" });
          continue;
        }
        if (sql === "BEGIN") inTransaction = true;
        if (sql === "COMMIT" || sql === "ROLLBACK") inTransaction = false;
        stepResults.push(result());
        stepErrors.push(null);
      }

      return new Response(JSON.stringify({
        baton: null,
        results: [
          {
            type: "ok",
            response: {
              type: "batch",
              result: { step_results: stepResults, step_errors: stepErrors },
            },
          },
          { type: "ok", response: { type: "close" } },
        ],
      }), { status: 200, headers: { "Content-Type": "application/json" } });
    });
    vi.stubGlobal("fetch", fetchMock);

    const resolved = resolveStorage({
      TURSO_DATABASE_URL: "libsql://example.turso.io",
      TURSO_AUTH_TOKEN: "test-token",
    });
    const db = resolved.database!;
    await expect(db.batch([
      db.prepare("INSERT FIRST"),
      db.prepare("FAIL MIDDLE"),
      db.prepare("INSERT LAST"),
    ])).rejects.toThrow("middle write failed");

    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(executed).toEqual(["BEGIN", "INSERT FIRST", "FAIL MIDDLE", "ROLLBACK"]);
    expect(executed).not.toContain("COMMIT");
    expect(executed).not.toContain("INSERT LAST");
  });
});

