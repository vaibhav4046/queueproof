import { describe, expect, it } from "vitest";
import { optimisticTriage, TriageRejected } from "../lib/optimistic-triage";
import type { Triage } from "../lib/server/task-identity";

const open: Triage = { state: "open", version: 1, taskKey: "k", changedSinceDecision: false };

describe("optimistic triage", () => {
  it("shows the new state before the server answers, then keeps the server's version", async () => {
    const seen: string[] = [];
    let release!: (value: Triage) => void;
    const pending = optimisticTriage({
      previous: open,
      next: "done",
      send: () => new Promise<Triage>((resolve) => { release = resolve; }),
      apply: (triage) => seen.push(`${triage.state}@${triage.version}`),
    });
    expect(seen).toEqual(["done@1"]);
    release({ ...open, state: "done", version: 2 });
    expect(await pending).toBeNull();
    expect(seen).toEqual(["done@1", "done@2"]);
  });

  it("rolls back to the previous state when the request fails", async () => {
    const seen: string[] = [];
    const error = await optimisticTriage({
      previous: open,
      next: "done",
      send: () => Promise.reject(new TriageRejected("Only the owner may do this.")),
      apply: (triage) => seen.push(`${triage.state}@${triage.version}`),
    });
    expect(error).toBe("Only the owner may do this.");
    expect(seen).toEqual(["done@1", "open@1"]);
  });

  it("takes the server's current state when it rejects a stale version", async () => {
    const seen: string[] = [];
    await optimisticTriage({
      previous: open,
      next: "done",
      send: () => Promise.reject(new TriageRejected("Changed elsewhere.", { ...open, version: 7 })),
      apply: (triage) => seen.push(`${triage.state}@${triage.version}`),
    });
    expect(seen.at(-1)).toBe("open@7");
  });
});
