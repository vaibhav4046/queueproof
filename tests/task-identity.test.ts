import { describe, expect, it } from "vitest";
import { evidenceFingerprint, resolveDecision, type Decision } from "../lib/server/task-identity";

const record = {
  provider: "linear",
  recordId: "LIN-41",
  title: "AUTH-41 token refresh",
  excerpt: "Priya will ship the AUTH-41 fix before Friday.",
  metadata: { status: "In Progress" } as Record<string, unknown>,
};

const decision = (keys: string[]): Decision => ({
  taskKey: keys[0]!, state: "done", version: 3, evidenceKeys: keys, updatedAt: "2026-01-01 00:00:00",
});

describe("evidence fingerprint", () => {
  it("ignores case, spacing and punctuation changes", async () => {
    expect(await evidenceFingerprint({ ...record, excerpt: "  priya WILL ship the AUTH-41 fix, before friday " }))
      .toBe(await evidenceFingerprint(record));
  });

  it("changes when the text, the source status or the deadline changes", async () => {
    const base = await evidenceFingerprint(record);
    for (const changed of [
      { ...record, excerpt: `${record.excerpt} The fix regressed.` },
      { ...record, metadata: { status: "Reopened" } },
      { ...record, metadata: { status: "In Progress", due_date: "2026-02-01" } },
      { ...record, recordId: "LIN-42" },
    ]) {
      expect(await evidenceFingerprint(changed)).not.toBe(base);
    }
  });
});

describe("carrying a decision across queue builds", () => {
  it("is open when nothing was decided", () => {
    expect(resolveDecision(["a"], [])).toEqual({ state: "open", version: 0, taskKey: "a", changedSinceDecision: false });
  });

  it("carries the decision when the rebuilt task has no new evidence", () => {
    expect(resolveDecision(["a"], [decision(["a", "b"])]))
      .toEqual({ state: "done", version: 3, taskKey: "a", changedSinceDecision: false });
  });

  it("reopens when the rebuilt task has evidence the person did not see", () => {
    expect(resolveDecision(["a", "c"], [decision(["a"])]))
      .toEqual({ state: "open", version: 3, taskKey: "a", changedSinceDecision: true });
  });

  it("ignores decisions that share no evidence", () => {
    expect(resolveDecision(["z"], [decision(["a"])]).version).toBe(0);
  });

  it("uses a deterministic key so two first writes collide", () => {
    expect(resolveDecision(["c", "a"], []).taskKey).toBe("a");
    expect(resolveDecision(["a", "c"], []).taskKey).toBe("a");
  });
});
