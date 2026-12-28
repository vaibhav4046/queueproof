/**
 * MEASUREMENT with a real model: `pnpm eval:judge`. It costs money and needs
 * QUEUEPROOF_JUDGE_URL, _MODEL and _API_KEY. It does not run in `pnpm test` or CI.
 * Search and synthesis are the shipped ones over the SIMULATED Helios corpus.
 */
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { createWorkspaceMcpHandler } from "../packages/mcp/src/server";
import { applyAnswerJudge, judgeConfig } from "../lib/server/answer-judge";

type Case = { q: string; facts: string[] };
const handler = createWorkspaceMcpHandler("workspace:judge-eval", ["queueproof:read"], "none", { fixtureCorpus: true });
const sleep = (ms: number) => new Promise((done) => setTimeout(done, ms));

async function search(query: string) {
  const response = await handler.fetch(new Request("https://eval.invalid/mcp/demo", {
    method: "POST",
    headers: { "Content-Type": "application/json", Accept: "application/json, text/event-stream" },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: "queueproof_search", arguments: { query } } }),
  }));
  const body = await response.text();
  return JSON.parse(body.split("\n").find((line) => line.startsWith("data: "))?.slice(6) ?? body).result.structuredContent as {
    answer: string;
    claims: Array<{ text: string; evidenceIds: string[]; providers: string[] }>;
    evidence: Array<{ evidenceId: string; title: string; excerpt: string }>;
    missingInformation: string[];
    validation: { status: string; evidenceCount: number };
  };
}

describe.runIf(process.env.QP_JUDGE_EVAL)("the answer judge on three question sets", () => {
  it("prints refusals, wrong refusals, cost and speed", async () => {
    const options = judgeConfig(process.env)!;
    expect(options, "set the three QUEUEPROOF_JUDGE_ settings").not.toBeNull();
    let calls = 0, unavailable = 0, tokens = 0;
    const times: number[] = [];

    /** The answer without the check, and with it. */
    async function judged(q: string) {
      const found = await search(q);
      const evidence = found.evidence.map((item) => ({ id: item.evidenceId, title: item.title, excerpt: item.excerpt }));
      for (let attempt = 0; ; attempt += 1) {
        const started = performance.now();
        const result = await applyAnswerJudge(q, found, evidence, options);
        const judge = (result.validation as { judge?: { status: string; tokens?: number | null } }).judge;
        if (!judge) return { found, result };
        if (judge.status === "judged") {
          calls += 1;
          tokens += judge.tokens ?? 0;
          times.push(performance.now() - started);
          return { found, result };
        }
        // A rate limit passes with time. After that, count it: the product keeps the answer.
        if (attempt === 6) { unavailable += 1; return { found, result }; }
        await sleep(5_000 * (attempt + 1));
      }
    }
    const refusedBy = (answer: { validation: { status: string } }) => (answer.validation.status === "abstained" ? 1 : 0);
    const hasFacts = (answer: { answer: string }, facts: string[]) =>
      facts.every((fact) => answer.answer.toLowerCase().includes(fact.toLowerCase()));

    const sets = [["development", "rag-cases"], ["held-out 1", "rag-heldout"], ["held-out 2", "rag-heldout-2"]] as const;
    console.log(`JUDGE model ${options.model}`);
    for (const [name, file] of sets) {
      if (process.env.QP_JUDGE_SET && process.env.QP_JUDGE_SET !== name) continue;
      const set = JSON.parse(readFileSync(new URL(`../evals/fixtures/${file}.json`, import.meta.url), "utf8")) as { answerable: Case[]; unanswerable: string[] };
      const before = { facts: 0, wrong: 0, refused: 0 };
      const after = { facts: 0, wrong: 0, refused: 0 };
      let lost = 0;
      for (const item of set.answerable) {
        const { found, result } = await judged(item.q);
        before.wrong += refusedBy(found);
        after.wrong += refusedBy(result);
        before.facts += hasFacts(found, item.facts) ? 1 : 0;
        after.facts += hasFacts(result, item.facts) ? 1 : 0;
        if (hasFacts(found, item.facts) && !hasFacts(result, item.facts)) lost += 1;
      }
      for (const q of set.unanswerable) {
        const { found, result } = await judged(q);
        before.refused += refusedBy(found);
        after.refused += refusedBy(result);
      }
      console.log([
        `JUDGE ${name}: correct refusals ${before.refused} -> ${after.refused} of ${set.unanswerable.length}`,
        `JUDGE ${name}: refusals of answerable questions ${before.wrong} -> ${after.wrong} of ${set.answerable.length}`,
        `JUDGE ${name}: answers with all facts ${before.facts} -> ${after.facts} of ${set.answerable.length} (${lost} correct answers withheld)`,
      ].join("\n"));
    }
    times.sort((a, b) => a - b);
    console.log(`JUDGE cost: ${calls} calls, ${Math.round(tokens / Math.max(calls, 1))} tokens for each call, ${unavailable} unanswered; p50 ${Math.round(times[Math.floor(times.length / 2)] ?? 0)} ms, p95 ${Math.round(times[Math.floor(times.length * 0.95)] ?? 0)} ms`);
  }, 1_500_000);
});
