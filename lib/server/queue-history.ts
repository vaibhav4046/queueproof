import { normaliseUtcTimestamp } from "../../app/date-label";
import { requireDb } from "./runtime";
import { ensureCoreSchema } from "./store";
import { evidenceByTask } from "./triage";

export const HISTORY_BUILDS = 20;
export const HISTORY_SERIES = 5;

export type HistoryPoint = {
  asOf: string;
  score: number;
  rank: number;
  source: { provider: string; title: string; recordId: string; recordedAt: string | null; url: string | null };
  evidenceCount: number;
  simulated: boolean;
};

export type QueueHistory = {
  builds: string[];
  series: Array<{ id: string; title: string; points: HistoryPoint[] }>;
  simulated: boolean;
};

const iso = (value: string) => new Date(normaliseUtcTimestamp(value)).toISOString();
const safeUrl = (value: string | null) => (value && /^https?:\/\//i.test(value) ? value : null);

/**
 * Priority score of each task across queue builds.
 *
 * Two builds hold the same task when they cite the same source record. This is looser
 * than the triage rule on purpose: an edited record stays on the same line of the chart.
 */
export async function queueHistoryForWorkspace(workspaceId: string, seriesLimit = HISTORY_SERIES): Promise<QueueHistory> {
  await ensureCoreSchema();
  const db = requireDb();
  const latest = await db.prepare(
    `SELECT id, completed_at AS completedAt FROM ranking_runs WHERE workspace_id = ?
     ORDER BY completed_at DESC, created_at DESC LIMIT ${HISTORY_BUILDS}`,
  ).bind(workspaceId).all<{ id: string; completedAt: string }>();
  const runs = [...latest.results].reverse();
  if (!runs.length) return { builds: [], series: [], simulated: false };

  const runIds = runs.map((run) => run.id);
  const [items, evidence] = await Promise.all([
    db.prepare(
      `SELECT ri.ranking_run_id AS runId, ri.task_id AS taskId, ri.rank, ri.final_score AS score, tc.title
       FROM ranking_items ri JOIN task_candidates tc ON tc.id = ri.task_id
       WHERE ri.workspace_id = ? AND ri.ranking_run_id IN (${runIds.map(() => "?").join(", ")})
       ORDER BY ri.rank`,
    ).bind(workspaceId, ...runIds).all<{ runId: string; taskId: string; rank: number; score: number; title: string }>(),
    evidenceByTask(workspaceId, runIds),
  ]);

  const series: Array<{ id: string; title: string; records: Set<string>; points: HistoryPoint[] }> = [];
  for (const run of runs) {
    const used = new Set<string>();
    for (const item of items.results.filter((row) => row.runId === run.id)) {
      const sources = evidence.get(item.taskId) ?? [];
      // queue.ts writes the corroborating records first and the primary record last.
      const primary = sources.at(-1);
      if (!primary) continue;
      const records = sources.map((source) => `${source.provider}:${source.recordId}`);
      let line = series.find((entry) => !used.has(entry.id) && records.some((record) => entry.records.has(record)));
      if (!line) {
        line = { id: `series-${series.length + 1}`, title: item.title, records: new Set(), points: [] };
        series.push(line);
      }
      used.add(line.id);
      for (const record of records) line.records.add(record);
      line.title = item.title;
      line.points.push({
        asOf: iso(run.completedAt),
        score: Number(item.score),
        rank: Number(item.rank),
        source: {
          provider: primary.provider,
          title: primary.title,
          recordId: primary.recordId,
          recordedAt: primary.recordedAt,
          url: safeUrl(primary.url),
        },
        evidenceCount: sources.length,
        simulated: sources.some((source) => source.metadata.simulated === true),
      });
    }
  }

  const lastBuild = iso(runs.at(-1)!.completedAt);
  const scoreNow = (line: (typeof series)[number]) =>
    line.points.at(-1)!.asOf === lastBuild ? line.points.at(-1)!.score : -1;
  const shown = series.sort((a, b) => scoreNow(b) - scoreNow(a)).slice(0, seriesLimit);
  return {
    builds: runs.map((run) => iso(run.completedAt)),
    series: shown.map(({ id, title, points }) => ({ id, title, points })),
    simulated: shown.some((line) => line.points.some((point) => point.simulated)),
  };
}
