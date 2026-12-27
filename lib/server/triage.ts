import { requireDb } from "./runtime";
import { audit, ensureCoreSchema } from "./store";
import { evidenceFingerprint, resolveDecision, type Decision, type Triage, type TriageState } from "./task-identity";

const parse = <T>(value: string | null | undefined, fallback: T): T => {
  try {
    return value ? JSON.parse(value) as T : fallback;
  } catch {
    return fallback;
  }
};

/** Evidence of every task in the given ranking runs, grouped by task row id. */
export async function evidenceByTask(workspaceId: string, rankingRunIds: string[]) {
  const byTask = new Map<string, Array<{
    provider: string; recordId: string; title: string; excerpt: string;
    metadata: Record<string, unknown>; url: string | null; recordedAt: string | null; fingerprint: string;
  }>>();
  if (!rankingRunIds.length) return byTask;
  const rows = await requireDb().prepare(
    `SELECT te.task_id AS taskId, sr.provider, sr.external_id AS externalId, sr.title, sr.excerpt,
            sr.metadata_json AS metadataJson, sr.source_url AS url, sr.source_timestamp AS recordedAt
     FROM ranking_items ri
     JOIN task_evidence te ON te.task_id = ri.task_id AND te.workspace_id = ri.workspace_id
     JOIN source_references sr ON sr.id = te.source_id AND sr.workspace_id = te.workspace_id
     WHERE ri.workspace_id = ? AND ri.ranking_run_id IN (${rankingRunIds.map(() => "?").join(", ")})
     ORDER BY te.rowid`,
  ).bind(workspaceId, ...rankingRunIds).all<{
    taskId: string; provider: string; externalId: string | null; title: string; excerpt: string;
    metadataJson: string; url: string | null; recordedAt: string | null;
  }>();
  for (const row of rows.results) {
    const metadata = parse<Record<string, unknown>>(row.metadataJson, {});
    const evidence = {
      provider: row.provider,
      recordId: String(metadata.source_external_id ?? row.externalId ?? ""),
      title: row.title,
      excerpt: row.excerpt,
      metadata,
      url: row.url,
      recordedAt: row.recordedAt,
    };
    const list = byTask.get(row.taskId) ?? [];
    list.push({ ...evidence, fingerprint: await evidenceFingerprint(evidence) });
    byTask.set(row.taskId, list);
  }
  return byTask;
}

async function decisionsForWorkspace(workspaceId: string): Promise<Decision[]> {
  const rows = await requireDb().prepare(
    `SELECT task_key AS taskKey, state, version, evidence_keys_json AS evidenceKeysJson, updated_at AS updatedAt
     FROM task_triage WHERE workspace_id = ? ORDER BY updated_at DESC, task_key`,
  ).bind(workspaceId).all<{ taskKey: string; state: TriageState; version: number; evidenceKeysJson: string; updatedAt: string }>();
  return rows.results.map((row) => ({ ...row, evidenceKeys: parse<string[]>(row.evidenceKeysJson, []) }));
}

/** Resolve the carried triage mark for each task of one ranking run. */
export async function triageForRun(workspaceId: string, rankingRunId: string): Promise<Map<string, Triage>> {
  const [evidence, decisions] = await Promise.all([
    evidenceByTask(workspaceId, [rankingRunId]),
    decisionsForWorkspace(workspaceId),
  ]);
  return new Map([...evidence].map(([taskId, items]) =>
    [taskId, resolveDecision(items.map((item) => item.fingerprint), decisions)]));
}

export type TriageWrite =
  | { ok: true; triage: Triage }
  | { ok: false; status: 404 | 409; error: string; current?: Triage };

/**
 * Change one mark with optimistic concurrency. One SQL statement does the compare and
 * the write, so two requests with the same `expectedVersion` cannot both succeed.
 */
export async function setTriage(input: {
  workspaceId: string;
  actorId: string;
  packetId: string;
  state: TriageState;
  expectedVersion: number;
}): Promise<TriageWrite> {
  await ensureCoreSchema();
  const db = requireDb();
  const packet = await db.prepare(
    `SELECT task_id AS taskId FROM execution_packets WHERE workspace_id = ? AND id = ? LIMIT 1`,
  ).bind(input.workspaceId, input.packetId).first<{ taskId: string }>();
  if (!packet) return { ok: false, status: 404, error: "Task not found in this workspace." };

  const latest = await db.prepare(
    `SELECT id FROM ranking_runs WHERE workspace_id = ? ORDER BY completed_at DESC, created_at DESC LIMIT 1`,
  ).bind(input.workspaceId).first<{ id: string }>();
  const evidence = latest ? (await evidenceByTask(input.workspaceId, [latest.id])).get(packet.taskId) : undefined;
  if (!evidence) {
    return { ok: false, status: 409, error: "The queue was rebuilt after you loaded it. Reload the queue." };
  }

  const keys = evidence.map((item) => item.fingerprint);
  const current = resolveDecision(keys, await decisionsForWorkspace(input.workspaceId));
  const conflict = async (): Promise<TriageWrite> => ({
    ok: false,
    status: 409,
    error: "This task changed after you loaded it. The latest state is now shown.",
    current: resolveDecision(keys, await decisionsForWorkspace(input.workspaceId)),
  });
  if (current.version !== input.expectedVersion) return conflict();

  const keysJson = JSON.stringify([...new Set(keys)]);
  const write = current.version === 0
    ? db.prepare(
      `INSERT OR IGNORE INTO task_triage (workspace_id, task_key, state, version, evidence_keys_json, actor_id)
       VALUES (?, ?, ?, 1, ?, ?)`,
    ).bind(input.workspaceId, current.taskKey, input.state, keysJson, input.actorId)
    : db.prepare(
      `UPDATE task_triage SET state = ?, version = version + 1, evidence_keys_json = ?, actor_id = ?,
       updated_at = CURRENT_TIMESTAMP WHERE workspace_id = ? AND task_key = ? AND version = ?`,
    ).bind(input.state, keysJson, input.actorId, input.workspaceId, current.taskKey, current.version);
  if ((await write.run()).meta.changes !== 1) return conflict();

  await audit({
    workspaceId: input.workspaceId,
    actorId: input.actorId,
    operation: "queue.triage",
    targetType: "task",
    targetId: packet.taskId,
    outcome: "success",
    riskClass: "write",
    metadata: { state: input.state, version: current.version + 1 },
  });
  return {
    ok: true,
    triage: { state: input.state, version: current.version + 1, taskKey: current.taskKey, changedSinceDecision: false },
  };
}
