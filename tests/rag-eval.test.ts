/**
 * Offline retrieval-and-answer evaluation: `pnpm eval:rag`.
 *
 * Every question goes through the real `queueproof_search` MCP tool on the anonymous surface
 * with no reviewer workspace, so it is answered from the bundled Helios corpus by the same
 * planner, retriever and synthesiser the demo ships. No key, network or model call is used.
 * The hosted HydraDB retrieval path is NOT measured here.
 *
 * The floors are the values measured when the set was written. They catch regressions; they
 * are not quality targets. The question set was written before the first run.
 */
import { readFileSync } from "node:fs";
import { describe, expect, it, vi } from "vitest";
import { searchDemoCorpus } from "../packages/mcp/src/demo-corpus";
import { createWorkspaceMcpHandler } from "../packages/mcp/src/server";

vi.mock("../packages/mcp/src/demo-corpus", async (importOriginal) => {
  const real = await importOriginal<typeof import("../packages/mcp/src/demo-corpus")>();
  return { ...real, searchDemoCorpus: vi.fn(real.searchDemoCorpus) };
});

type Case = { q: string; gold: string[]; facts: string[] };
const { answerable, unanswerable } = JSON.parse(
  readFileSync(new URL("../evals/fixtures/rag-cases.json", import.meta.url), "utf8"),
) as { answerable: Case[]; unanswerable: string[] };

const LATENCY_ROUNDS = 5;
const handler = createWorkspaceMcpHandler("workspace:rag-eval", ["queueproof:read"], "none", { fixtureCorpus: true });

async function ask(query: string) {
  const started = performance.now();
  const response = await handler.fetch(new Request("https://eval.invalid/mcp/demo", {
    method: "POST",
    headers: { "Content-Type": "application/json", Accept: "application/json, text/event-stream" },
    body: JSON.stringify({
      jsonrpc: "2.0", id: 1, method: "tools/call",
      params: { name: "queueproof_search", arguments: { query } },
    }),
  }));
  const body = await response.text();
  const ms = performance.now() - started;
  const data = body.split("\n").find((line) => line.startsWith("data: "))?.slice(6) ?? body;
  const result = JSON.parse(data).result.structuredContent as {
    answer: string;
    citations: Array<{ sourceId: string }>;
    validation: { status: "grounded" | "partial" | "abstained" };
    callCount: number;
    estimatedCostUnits: number;
  };
  const retrieved = vi.mocked(searchDemoCorpus).mock.results.at(-1)?.value ?? [];
  return { ...result, ms, top5: retrieved.slice(0, 5).map((hit: { sourceId: string }) => hit.sourceId) };
}

const clip = (answer: string) => answer.replace(/\s+/g, " ").slice(0, 160);

const mean = (values: number[]) => values.reduce((sum, value) => sum + value, 0) / values.length;

describe("offline RAG evaluation", () => {
  it("answers a PR status question from that pull request only", async () => {
    const result = await ask("Is PR #818 merged?");
    expect(result.citations.map((citation) => citation.sourceId)).toEqual(["github:helios/atlas-firmware#818"]);
    expect(result.answer).not.toContain("Merged");
  });

  it.each(["Is PR #81 merged?", "Is PR 81 merged?", "Is BUG-12 fixed?"])(
    "matches whole numbers only: %s",
    async (query) => {
      const result = await ask(query);
      expect(result.citations).toEqual([]);
      expect(result.validation.status).toBe("abstained");
    },
  );

  it.each(["Is PR 818 merged?", "Is #818 merged?", "Is pull request 818 merged?"])(
    "does not borrow another pull request's merge date: %s",
    async (query) => {
      const result = await ask(query);
      expect(result.citations.map((citation) => citation.sourceId)).toEqual(["github:helios/atlas-firmware#818"]);
      expect(result.answer).not.toContain("Merged");
    },
  );

  it.each(["Hey, is PR 818 merged?", "Is PR 818 merged, and when?", "Is PR 818 merged for BUG-123?"])(
    "drops other pull requests from a compound question: %s",
    async (query) => {
      const result = await ask(query);
      expect(result.citations.map((citation) => citation.sourceId).filter((id) => /#(?!818$)\d+$/.test(id))).toEqual([]);
      expect(result.answer).not.toContain("Merged");
    },
  );

  it("still gives the merge date of the pull request that was asked about", async () => {
    const result = await ask("When was PR 812 merged?");
    expect(result.citations.map((citation) => citation.sourceId)).toEqual(["github:helios/atlas-firmware#812"]);
    expect(result.answer).toContain("12 March 2026");
  });

  it("does not read a ranking such as #1 as a pull request", async () => {
    const result = await ask("Who owns the #1 Atlas firmware rollout?");
    expect(result.citations.length).toBeGreaterThan(0);
  });

  it("meets the recorded floors", async () => {
    vi.mocked(searchDemoCorpus).mockClear();
    const answered = [];
    for (const item of answerable) {
      const result = await ask(item.q);
      const cited = result.citations.map((citation) => citation.sourceId);
      answered.push({
        q: item.q,
        status: result.validation.status,
        recall: item.gold.filter((id) => result.top5.includes(id)).length / item.gold.length,
        cited: cited.length,
        citedGold: cited.filter((id) => item.gold.includes(id)).length,
        answer: clip(result.answer),
        factsFound: item.facts.every((fact) => result.answer.toLowerCase().includes(fact.toLowerCase())),
        calls: result.callCount,
        units: result.estimatedCostUnits,
      });
    }
    const refused = [];
    for (const q of unanswerable) {
      const result = await ask(q);
      refused.push({ q, status: result.validation.status, answer: clip(result.answer), calls: result.callCount, units: result.estimatedCostUnits });
    }
    expect(vi.mocked(searchDemoCorpus)).toHaveBeenCalledTimes(answerable.length + unanswerable.length);

    const latencies: number[] = [];
    for (let round = 0; round < LATENCY_ROUNDS; round += 1) {
      for (const q of [...answerable.map((item) => item.q), ...unanswerable]) latencies.push((await ask(q)).ms);
    }
    latencies.sort((a, b) => a - b);
    const percentile = (p: number) => latencies[Math.ceil(p * latencies.length) - 1];

    const all = [...answered, ...refused];
    const score = {
      recallAt5: mean(answered.map((row) => row.recall)),
      citationPrecision: answered.reduce((n, row) => n + row.citedGold, 0) /
        answered.reduce((n, row) => n + row.cited, 0),
      goldCited: answered.filter((row) => row.citedGold > 0).length,
      factsFound: answered.filter((row) => row.factsFound).length,
      abstained: refused.filter((row) => row.status === "abstained").length,
      falseAbstentions: answered.filter((row) => row.status === "abstained").length,
    };

    console.log([
      `OFFLINE RAG EVAL (bundled Helios corpus; ${answerable.length} answerable, ${unanswerable.length} unanswerable)`,
      `  retrieval recall@5        ${score.recallAt5.toFixed(3)}`,
      `  citation precision        ${score.citationPrecision.toFixed(3)}  (cited sources that are labelled gold)`,
      `  answers citing gold       ${score.goldCited}/${answerable.length}`,
      `  answers with all facts    ${score.factsFound}/${answerable.length}`,
      `  correct abstention        ${score.abstained}/${unanswerable.length}`,
      `  false abstention          ${score.falseAbstentions}/${answerable.length}`,
      `  latency p50 / p95         ${percentile(0.5).toFixed(1)} / ${percentile(0.95).toFixed(1)} ms  (in-process, n=${latencies.length})`,
      `  cost per query            ${mean(all.map((r) => r.calls)).toFixed(2)} retrieval calls, ${mean(all.map((r) => r.units)).toFixed(2)} relative units, 0 model calls`,
      "  NOT MEASURED              hosted HydraDB recall, latency and dollar cost; semantic entailment of citations",
      "MISSES",
      ...answered.filter((row) => row.recall < 1).map((row) => `  recall ${row.recall.toFixed(2)}   ${row.q}`),
      ...answered.filter((row) => !row.factsFound).map((row) => `  fact missing  [${row.status}] ${row.q}\n      got: ${row.answer}`),
      ...answered.filter((row) => row.cited > row.citedGold).map((row) => `  off-gold cite ${row.cited - row.citedGold}/${row.cited}  ${row.q}`),
      ...refused.filter((row) => row.status !== "abstained").map((row) => `  should abstain [${row.status}] ${row.q}\n      got: ${row.answer}`),
    ].join("\n"));

    expect(score.recallAt5).toBeGreaterThanOrEqual(FLOORS.recallAt5);
    expect(score.citationPrecision).toBeGreaterThanOrEqual(FLOORS.citationPrecision);
    expect(score.goldCited).toBeGreaterThanOrEqual(FLOORS.goldCited);
    expect(score.factsFound).toBeGreaterThanOrEqual(FLOORS.factsFound);
    expect(score.abstained).toBeGreaterThanOrEqual(FLOORS.abstained);
    expect(score.falseAbstentions).toBeLessThanOrEqual(FLOORS.falseAbstentions);
  }, 60_000);

  // A second set, committed before the rule for "what is not stated" was written. It prints
  // totals only. Reading its misses and then changing the rule would spend the set.
  it("measures the held-out set", async () => {
    const heldOut = JSON.parse(
      readFileSync(new URL("../evals/fixtures/rag-heldout.json", import.meta.url), "utf8"),
    ) as { answerable: Case[]; unanswerable: string[] };
    let factsFound = 0;
    let falseAbstentions = 0;
    let abstained = 0;
    // "Warned": the answer is not marked fully proven (partial or refused).
    let warnedAnswerable = 0;
    let warnedUnanswerable = 0;
    for (const item of heldOut.answerable) {
      const result = await ask(item.q);
      if (result.validation.status !== "grounded") warnedAnswerable += 1;
      if (result.validation.status === "abstained") falseAbstentions += 1;
      if (item.facts.every((fact) => result.answer.toLowerCase().includes(fact.toLowerCase()))) factsFound += 1;
    }
    for (const q of heldOut.unanswerable) {
      const { status } = (await ask(q)).validation;
      if (status === "abstained") abstained += 1;
      if (status !== "grounded") warnedUnanswerable += 1;
    }
    console.log([
      `HELD-OUT (${heldOut.answerable.length} answerable, ${heldOut.unanswerable.length} unanswerable)`,
      `  held-out answers with all facts  ${factsFound}/${heldOut.answerable.length}`,
      `  held-out correct abstention      ${abstained}/${heldOut.unanswerable.length}`,
      `  held-out false abstention        ${falseAbstentions}/${heldOut.answerable.length}`,
      `  held-out warned, unanswerable    ${warnedUnanswerable}/${heldOut.unanswerable.length}  (higher is better)`,
      `  held-out warned, answerable      ${warnedAnswerable}/${heldOut.answerable.length}  (lower is better)`,
    ].join("\n"));
  }, 60_000);
});

const FLOORS = { recallAt5: 0.97, citationPrecision: 0.459, goldCited: 30, factsFound: 26, abstained: 2, falseAbstentions: 0 };
