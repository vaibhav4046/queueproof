/**
 * MEASUREMENT: does a "done" mark survive a queue rebuild, and does it ever hide new
 * evidence? Run `pnpm eval:carryover`. The records and the provider are SIMULATED. The
 * queue compiler, the database and the triage code are the real ones.
 */
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { createFakeProviders } from "../integration/fakes/providers.mjs";
import { encryptSecret } from "../lib/server/crypto";
import { generateQueueForWorkspace } from "../lib/server/queue";
import { requireDb } from "../lib/server/runtime";
import { createId, ensureCoreSchema } from "../lib/server/store";
import { setTriage } from "../lib/server/triage";

type Records = ReturnType<typeof createFakeProviders>["builds"][number];
type Item = {
  taskId: string; packetId: string; title: string; triage: { state: string };
  packet: { evidence: Array<{ externalId: string }> };
};

const TARGET = "LIN-41";
const fake = createFakeProviders();
const [auth, billing, renewal, , escalation] = fake.builds[3]!;
const BASE: Records = [auth!, billing!, renewal!];

const changeTarget = (patch: Partial<Records[number]>) => (records: Records): Records =>
  records.map((record) => record.id === TARGET ? { ...record, ...patch } : record);

const scenarios: Array<{ name: string; expected: "carry" | "reopen"; before?: Records; after: (records: Records) => Records }> = [
  { name: "same records", expected: "carry", after: (records) => records },
  { name: "provider returns another order", expected: "carry", after: (records) => [...records].reverse() },
  { name: "provider gives new chunk ids", expected: "carry", after: changeTarget({ chunkId: "other-chunk" }) },
  { name: "case, spacing and punctuation change", expected: "carry",
    after: changeTarget({ excerpt: `  ${auth!.excerpt.replace("fix before", "Fix,   before")}  ` }) },
  { name: "unrelated record arrives", expected: "carry", after: (records) => [...records, fake.builds[3]![3]!] },
  { name: "one supporting record not returned", expected: "carry", before: [...BASE, escalation!], after: () => BASE },
  { name: "new record about the same task", expected: "reopen", after: (records) => [...records, escalation!] },
  { name: "deadline moves in the text", expected: "reopen", after: changeTarget({ excerpt: auth!.excerpt.replace("Friday", "Monday") }) },
  { name: "comment appended: fix regressed", expected: "reopen", after: changeTarget({ excerpt: `${auth!.excerpt} The fix regressed in staging.` }) },
  { name: "status changes, text does not", expected: "reopen", after: changeTarget({ metadata: { ...auth!.metadata, status: "Reopened" } }) },
  { name: "record retitled", expected: "reopen", after: changeTarget({ title: "AUTH-41 token refresh rollback (simulated)" }) },
  // Known weak case. Nothing changed, but retrieval returned a different part of the record.
  { name: "other part of the same record returned", expected: "carry",
    after: changeTarget({ excerpt: "Priya will add a regression test for the AUTH-41 fix.", chunkId: "chunk-2" }) },
];

async function workspace() {
  const db = requireDb();
  const id = createId("ws");
  const user = `user:eval-${id}`;
  await db.batch([
    db.prepare("INSERT INTO users (id, email) VALUES (?, ?)").bind(user, `${id}@example.invalid`),
    db.prepare("INSERT INTO workspaces (id, slug, name) VALUES (?, ?, 'Simulated')").bind(id, id),
    db.prepare("INSERT INTO workspace_members (id, workspace_id, user_id, role) VALUES (?, ?, ?, 'owner')")
      .bind(createId("member"), id, user),
    db.prepare("INSERT INTO hydradb_accounts (id, workspace_id, encrypted_api_key, key_fingerprint) VALUES (?, ?, ?, 'sim')")
      .bind(createId("hydra"), id, await encryptSecret("simulated-key-not-real")),
    ...fake.providers().map((provider) => db.prepare(
      `INSERT INTO connectors (id, workspace_id, hydradb_connector_id, provider, name, database, state)
       VALUES (?, ?, ?, ?, ?, 'work', 'data_verified')`,
    ).bind(createId("connector"), id, `sim-${provider}`, provider, provider)),
  ]);
  return { id, user };
}

const build = async (space: { id: string; user: string }, records: Records) => {
  fake.state.records = records;
  return (await generateQueueForWorkspace(space.id, space.user)).items as unknown as Item[];
};
const target = (items: Item[]) =>
  items.find((entry) => entry.packet.evidence.some((evidence) => evidence.externalId.startsWith(`${TARGET}#`)))!;

beforeAll(async () => {
  vi.stubEnv("QUEUEPROOF_ENCRYPTION_KEY", "carryover-eval-key-material-32-characters");
  vi.stubGlobal("fetch", fake.fetch);
  await ensureCoreSchema();
});
afterAll(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

describe("carry-over of a done mark across queue builds", () => {
  it("never hides new evidence, and carries the mark when nothing changed", async () => {
    const strategies = ["task row id", "same title", "evidence fingerprint"] as const;
    const score = Object.fromEntries(strategies.map((name) => [name, { correct: 0, hid: 0, reopened: 0 }]));
    const lines: string[] = [];

    for (const scenario of scenarios) {
      const space = await workspace();
      const first = target(await build(space, scenario.before ?? BASE));
      await setTriage({ workspaceId: space.id, actorId: space.user, packetId: first.packetId, state: "done", expectedVersion: 0 });
      const second = target(await build(space, scenario.after(scenario.before ?? BASE)));
      expect(second, `${scenario.name}: the task is in the rebuilt queue`).toBeDefined();
      const carried = {
        "task row id": second.taskId === first.taskId,
        "same title": second.title === first.title,
        "evidence fingerprint": second.triage.state === "done",
      };
      for (const name of strategies) {
        if (carried[name] === (scenario.expected === "carry")) score[name]!.correct += 1;
        else if (carried[name]) score[name]!.hid += 1;
        else score[name]!.reopened += 1;
      }
      lines.push(`  ${scenario.name.padEnd(40)} expect ${scenario.expected.padEnd(6)} got ${carried["evidence fingerprint"] ? "carry" : "reopen"}`);
    }

    console.log([
      `MEASURED carry-over, ${scenarios.length} simulated rebuild cases`,
      ...lines,
      ...strategies.map((name) =>
        `  ${name.padEnd(22)} correct ${score[name]!.correct}/${scenarios.length}, hid new evidence ${score[name]!.hid}, reopened without cause ${score[name]!.reopened}`),
    ].join("\n"));

    expect(score["evidence fingerprint"]).toEqual({ correct: 11, hid: 0, reopened: 1 });
    expect(score["task row id"]!.correct).toBe(5);
    expect(score["same title"]!.hid).toBeGreaterThan(0);
  });

  it("accepts one of 25 concurrent writes, for a new mark and for an existing one", async () => {
    const space = await workspace();
    const task = target(await build(space, BASE));
    const db = requireDb();
    const prepare = db.prepare.bind(db);
    for (const [expectedVersion, state] of [[0, "done"], [1, "open"]] as const) {
      // Hold each write until all 25 requests reach it. So all 25 pass the version
      // check in code, and only the SQL statement can stop 24 of them.
      let arrived = 0;
      let release!: () => void;
      const all = new Promise<void>((resolve) => { release = resolve; });
      const spy = vi.spyOn(db, "prepare").mockImplementation((sql: string) => {
        const statement = prepare(sql);
        if (!/^\s*(INSERT OR IGNORE INTO|UPDATE) task_triage/.test(sql)) return statement;
        return { bind: (...args: unknown[]) => ({ run: async () => {
          if (++arrived === 25) release();
          await all;
          return statement.bind(...args as never[]).run();
        } }) } as never;
      });
      const results = await Promise.all(Array.from({ length: 25 }, () => setTriage({
        workspaceId: space.id, actorId: space.user, packetId: task.packetId, state, expectedVersion,
      })));
      spy.mockRestore();
      const accepted = results.filter((result) => result.ok).length;
      console.log(`MEASURED race at version ${expectedVersion}: ${arrived} writes reached the database, ${accepted} accepted`);
      expect(accepted).toBe(1);
    }
  });
});
