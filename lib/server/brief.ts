import { composeBrief, type Brief, type BriefInput } from "../brief";
import { listQueueForWorkspace } from "./queue";
import { queueHistoryForWorkspace } from "./queue-history";
import { requireDb } from "./runtime";

type StoredTask = {
  title: string; finalScore: number; confidence: number; owner: string | null; deadline: string | null;
  componentScores: Record<string, number>; penalties: Record<string, number>;
  packet: {
    recommended_safe_action?: string;
    evidence?: Array<{ provider: string; title: string; excerpt: string; timestamp?: string | null; url?: string | null; metadata?: Record<string, unknown> }>;
  };
  triage?: { state: string; changedSinceDecision: boolean };
};

/** Proposals that no person has decided yet. */
async function waitingProposals(workspaceId: string) {
  const rows = await requireDb().prepare(
    `SELECT ap.payload_json AS payloadJson, ap.risk_class AS riskClass
     FROM action_proposals ap LEFT JOIN action_approvals aa ON aa.proposal_id = ap.id
     WHERE ap.workspace_id = ? AND ap.status = 'proposed' AND aa.proposal_id IS NULL
     ORDER BY ap.created_at, ap.id LIMIT 20`,
  ).bind(workspaceId).all<{ payloadJson: string; riskClass: string }>();
  return rows.results.map((row) => {
    let title = "";
    try { title = String((JSON.parse(row.payloadJson) as { title?: unknown }).title ?? ""); } catch { /* shown as untitled */ }
    return { title: title || "Untitled proposal", risk: row.riskClass };
  });
}

export async function briefForWorkspace(workspaceId: string): Promise<Brief> {
  const [queue, history, waiting] = await Promise.all([
    listQueueForWorkspace(workspaceId),
    queueHistoryForWorkspace(workspaceId, Number.POSITIVE_INFINITY),
    waitingProposals(workspaceId),
  ]);
  const last = history.builds.at(-1);
  const previous = history.builds.at(-2);
  const changes: BriefInput["changes"] = { added: [], moved: [], removed: [] };
  if (previous) {
    for (const line of history.series) {
      const now = line.points.find((point) => point.asOf === last);
      const before = line.points.find((point) => point.asOf === previous);
      if (now && !before) changes.added.push({ title: line.title, score: now.score });
      else if (now && before && now.score !== before.score) changes.moved.push({ title: line.title, from: before.score, to: now.score });
      else if (!now && before) changes.removed.push({ title: line.title, score: before.score });
    }
  }
  const items = queue.items as unknown as StoredTask[];
  return composeBrief({
    builtAt: queue.generatedAt ? last ?? queue.generatedAt : null,
    previousBuiltAt: previous ?? null,
    changes,
    waiting,
    unansweredSources: ("unansweredSources" in queue && queue.unansweredSources) || [],
    quietSources: ("quietSources" in queue && queue.quietSources) || [],
    simulated: items.some((task) => task.packet.evidence?.some((source) => source.metadata?.simulated === true)),
    tasks: items.map((task) => ({
      title: task.title,
      score: task.finalScore,
      confidence: task.confidence,
      owner: task.owner,
      deadline: task.deadline,
      nextStep: task.packet.recommended_safe_action ?? "Open the task and read its proof.",
      componentScores: task.componentScores,
      penalties: task.penalties,
      evidence: (task.packet.evidence ?? []).map((source) => ({
        provider: source.provider, title: source.title, excerpt: source.excerpt,
        recordedAt: source.timestamp ?? null, url: source.url ?? null,
      })),
      done: task.triage?.state === "done",
      reopened: task.triage?.changedSinceDecision === true,
    })),
  });
}
