import { sha256 } from "../../packages/security/src";

/**
 * A queue build gives every task a new row id. A person's "done" mark therefore cannot
 * hang on the id. It hangs on the evidence the person saw.
 *
 * The rule has one bias. A mark must never hide new evidence. A false reopen costs one
 * click. A false carry loses work.
 */

export type EvidenceIdentity = {
  provider: string;
  recordId: string;
  title: string;
  excerpt: string;
  metadata: Record<string, unknown>;
};

/** Source fields that can change the meaning of a task while its text stays the same. */
const STATE_FIELDS = ["status", "state", "deadline", "due_date", "due_at", "assignee", "assignee_name"];

const normalise = (value: string) =>
  value.normalize("NFKC").toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim();

export function evidenceFingerprint(evidence: EvidenceIdentity): Promise<string> {
  return sha256(JSON.stringify([
    evidence.provider,
    evidence.recordId,
    normalise(evidence.title),
    normalise(evidence.excerpt),
    STATE_FIELDS.map((field) => normalise(String(evidence.metadata[field] ?? ""))),
  ]));
}

export type TriageState = "open" | "done";

export type Decision = {
  taskKey: string;
  state: TriageState;
  version: number;
  evidenceKeys: string[];
  updatedAt: string;
};

export type Triage = {
  state: TriageState;
  /** Optimistic-concurrency token. 0 means that no row exists. */
  version: number;
  taskKey: string;
  changedSinceDecision: boolean;
};

/** `decisions` must be ordered newest first. */
export function resolveDecision(evidenceKeys: string[], decisions: Decision[]): Triage {
  const current = new Set(evidenceKeys);
  // The second search covers a row whose evidence moved on. Its key is still taken, so a
  // task with that key must resolve to it, or no write could ever succeed.
  const match = decisions.find((item) => item.evidenceKeys.some((key) => current.has(key)))
    ?? decisions.find((item) => current.has(item.taskKey));
  if (!match) {
    return { state: "open", version: 0, taskKey: [...evidenceKeys].sort()[0] ?? "", changedSinceDecision: false };
  }
  const seen = new Set(match.evidenceKeys);
  const unseen = evidenceKeys.some((key) => !seen.has(key));
  const reopened = unseen && match.state !== "open";
  return {
    state: reopened ? "open" : match.state,
    version: match.version,
    taskKey: match.taskKey,
    changedSinceDecision: reopened,
  };
}
