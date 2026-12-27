import type { Triage, TriageState } from "./server/task-identity";

export class TriageRejected extends Error {
  constructor(message: string, readonly current?: Triage) {
    super(message);
  }
}

/**
 * Show the new state at once. Then keep the server's answer, or roll back.
 * On a conflict the server sends its current state, which replaces the old one.
 * Returns the error message, or null when the server accepted the change.
 */
export async function optimisticTriage(input: {
  previous: Triage;
  next: TriageState;
  send: (expectedVersion: number) => Promise<Triage>;
  apply: (triage: Triage) => void;
}): Promise<string | null> {
  const { previous, next, send, apply } = input;
  apply({ ...previous, state: next, changedSinceDecision: false });
  try {
    apply(await send(previous.version));
    return null;
  } catch (error) {
    apply(error instanceof TriageRejected && error.current ? error.current : previous);
    return error instanceof Error ? error.message : "The change was not saved.";
  }
}

export async function sendTriage(packetId: string, state: TriageState, expectedVersion: number): Promise<Triage> {
  const response = await fetch("/api/queue/triage", {
    method: "PATCH",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ packetId, state, expectedVersion }),
    signal: AbortSignal.timeout(15_000),
  });
  const body = await response.json().catch(() => ({})) as { triage?: Triage; current?: Triage; error?: string };
  if (!response.ok || !body.triage) {
    throw new TriageRejected(body.error ?? `The change was not saved (${response.status}).`, body.current);
  }
  return body.triage;
}
