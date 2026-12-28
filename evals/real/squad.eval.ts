/**
 * MEASUREMENT ON REAL DATA: `pnpm eval:real`. SQuAD 2.0 development set: paragraphs from
 * Wikipedia and questions written by people, about half of which the paragraph cannot
 * answer. The answer code and the model check are the shipped ones. The search is the
 * local baseline in retrieval.ts, NOT HydraDB.
 *
 * Embeddings and the model check run only when their settings are present, and cost money.
 */
import { createHash } from "node:crypto";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { applyAnswerJudge, judgeConfig } from "../../lib/server/answer-judge";
import { synthesiseGroundedAnswer } from "../../lib/server/synthesis";
import { bm25Index, fuse, vectorIndex, type Doc } from "./retrieval";

type Question = { question: string; is_impossible: boolean; answers: Array<{ text: string }> };
type Dataset = { data: Array<{ title: string; paragraphs: Array<{ context: string; qas: Question[] }> }> };

const RETRIEVAL_SAMPLE = 500;
const ANSWER_SAMPLE = 150;
const sleep = (ms: number) => new Promise((done) => setTimeout(done, ms));
const normal = (text: string) => text.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").replace(/\b(a|an|the)\b/g, " ").replace(/\s+/g, " ").trim();

/** A seeded choice, so that each run asks the same questions. */
function sample<T>(items: T[], count: number, seed = 20261228): T[] {
  let state = seed;
  const next = () => (state = (state * 48271) % 2147483647) / 2147483647;
  const copy = [...items];
  for (let i = copy.length - 1; i > 0; i -= 1) {
    const j = Math.floor(next() * (i + 1));
    [copy[i], copy[j]] = [copy[j]!, copy[i]!];
  }
  return copy.slice(0, count);
}

/** Vectors are kept in .data/, so that a run that meets a limit does not pay twice. */
async function embed(texts: string[]): Promise<number[][]> {
  const env = process.env;
  const file = `.data/squad/vectors-${env.QUEUEPROOF_EMBEDDINGS_MODEL!.replace(/[^\w.-]/g, "_")}.json`;
  const cache: Record<string, number[]> = existsSync(file) ? JSON.parse(readFileSync(file, "utf8")) : {};
  const key = (text: string) => createHash("sha256").update(text).digest("base64url");
  const missing = [...new Set(texts.filter((text) => !cache[key(text)]))];
  for (let start = 0; start < missing.length; start += 50) {
    const batch = missing.slice(start, start + 50);
    for (let attempt = 0; ; attempt += 1) {
      const response = await fetch(`${env.QUEUEPROOF_EMBEDDINGS_URL}/embeddings`, {
        method: "POST",
        headers: { Authorization: `Bearer ${env.QUEUEPROOF_EMBEDDINGS_API_KEY}`, "Content-Type": "application/json" },
        body: JSON.stringify({ model: env.QUEUEPROOF_EMBEDDINGS_MODEL, input: batch }),
        signal: AbortSignal.timeout(120_000),
      });
      if (response.ok) {
        const body = await response.json() as { data: Array<{ embedding: number[] }> };
        // Four decimals keep the order of the results and halve the file.
        body.data.forEach((entry, at) => { cache[key(batch[at]!)] = entry.embedding.map((v) => Math.round(v * 1e4) / 1e4); });
        writeFileSync(file, JSON.stringify(cache));
        break;
      }
      // A rate limit for each minute passes. Stop, with the reason, when it does not.
      if (response.status !== 429 || attempt === 10) throw new Error(`embeddings returned HTTP ${response.status}`);
      await sleep(65_000);
    }
  }
  return texts.map((text) => cache[key(text)]!);
}

describe.runIf(process.env.QP_REAL_EVAL)("real data: SQuAD 2.0", () => {
  it("measures search and answers", async () => {
    const dataset = JSON.parse(readFileSync(process.env.QP_REAL_FILE!, "utf8")) as Dataset;
    const docs: Doc[] = [];
    const questions: Array<Question & { doc: string }> = [];
    for (const [a, article] of dataset.data.entries()) {
      for (const [p, paragraph] of article.paragraphs.entries()) {
        const id = `${a}-${p}`;
        docs.push({ id, title: article.title.replace(/_/g, " "), text: paragraph.context });
        for (const qa of paragraph.qas) questions.push({ ...qa, doc: id });
      }
    }
    const words = docs.reduce((sum, doc) => sum + doc.text.split(/\s+/).length, 0);
    console.log(`REAL data: ${docs.length} paragraphs, ${words} words, ${questions.length} questions, ${questions.filter((q) => q.is_impossible).length} without an answer`);

    const answerable = questions.filter((q) => !q.is_impossible);
    const forSearch = sample(answerable, RETRIEVAL_SAMPLE);
    const answered = sample(answerable, ANSWER_SAMPLE, 7);
    const impossible = sample(questions.filter((q) => q.is_impossible), ANSWER_SAMPLE, 11);

    const lexical = bm25Index(docs);
    const useVectors = Boolean(process.env.QUEUEPROOF_EMBEDDINGS_URL);
    const asked = [...new Set([...forSearch, ...answered, ...impossible].map((q) => q.question))];
    let search: (question: string, limit: number) => Doc[] = lexical;
    const methods: Array<[string, (question: string, limit: number) => Doc[]]> = [["BM25 (words)", lexical]];
    if (useVectors) {
      const meaning = vectorIndex(docs, await embed(docs.map((doc) => `${doc.title}. ${doc.text}`)));
      const queries = await embed(asked);
      const vectorOf = new Map(asked.map((question, index) => [question, queries[index]!]));
      const semantic = (question: string, limit: number) => meaning(vectorOf.get(question)!, limit);
      const hybrid = (question: string, limit: number) => fuse([lexical(question, 50), semantic(question, 50)], limit);
      methods.push([`embeddings (${process.env.QUEUEPROOF_EMBEDDINGS_MODEL})`, semantic], ["hybrid (both, rank fusion)", hybrid]);
      search = hybrid;
    }
    for (const [name, method] of methods) {
      let first = 0, five = 0;
      for (const q of forSearch) {
        const found = method(q.question, 5).map((doc) => doc.id);
        first += found[0] === q.doc ? 1 : 0;
        five += found.includes(q.doc) ? 1 : 0;
      }
      console.log(`REAL search, ${name}: right paragraph first ${(first / forSearch.length * 100).toFixed(1)}%, in the top 5 ${(five / forSearch.length * 100).toFixed(1)}% (${forSearch.length} questions)`);
    }

    const judge = judgeConfig(process.env);
    let calls = 0, unchecked = 0, remembered = 0;
    // Verdicts are kept in .data/, so that a stopped run goes on where it was. The key holds
    // the question and every record shown to the model.
    const verdictFile = judge ? `.data/squad/verdicts-${judge.model.replace(/[^\w.-]/g, "_")}.json` : null;
    const verdicts: Record<string, { answer: string; status: string }> =
      verdictFile && existsSync(verdictFile) ? JSON.parse(readFileSync(verdictFile, "utf8")) : {};
    // A pause between calls keeps a free plan's limit for each minute.
    const gap = Number(process.env.QP_REAL_GAP_MS ?? 4_200);
    async function answer(question: string) {
      const evidence = search(question, 5).map((doc) => ({ id: doc.id, provider: "document", title: doc.title, excerpt: doc.text }));
      const synthesis = synthesiseGroundedAnswer(question, evidence);
      if (!judge) return { plain: synthesis, checked: synthesis };
      const key = createHash("sha256").update(JSON.stringify([question, evidence, synthesis.answer])).digest("base64url");
      const known = verdicts[key];
      if (known) {
        remembered += 1;
        return { plain: synthesis, checked: { ...synthesis, answer: known.answer, validation: { ...synthesis.validation, status: known.status } } };
      }
      for (let attempt = 0; ; attempt += 1) {
        const checked = await applyAnswerJudge(question, synthesis, evidence, judge);
        const verdict = (checked.validation as { judge?: { status: string } }).judge;
        if (!verdict) return { plain: synthesis, checked };
        if (verdict.status === "judged") {
          calls += 1;
          verdicts[key] = { answer: checked.answer, status: checked.validation.status };
          writeFileSync(verdictFile!, JSON.stringify(verdicts));
          await sleep(gap);
          return { plain: synthesis, checked };
        }
        if (attempt === 6) { unchecked += 1; return { plain: synthesis, checked }; }
        await sleep(5_000 * (attempt + 1));
      }
    }

    const total = { plain: { right: 0, withheld: 0, refused: 0 }, checked: { right: 0, withheld: 0, refused: 0 } };
    for (const q of answered) {
      const result = await answer(q.question);
      for (const key of ["plain", "checked"] as const) {
        const text = normal(result[key].answer);
        total[key].right += q.answers.some((gold) => ` ${text} `.includes(` ${normal(gold.text)} `)) ? 1 : 0;
        total[key].withheld += result[key].validation.status === "abstained" ? 1 : 0;
      }
    }
    for (const q of impossible) {
      const result = await answer(q.question);
      for (const key of ["plain", "checked"] as const) total[key].refused += result[key].validation.status === "abstained" ? 1 : 0;
    }
    for (const key of judge ? (["plain", "checked"] as const) : (["plain"] as const)) {
      const name = key === "plain" ? "no model" : `with the model check (${judge!.model})`;
      console.log([
        `REAL answers, ${name}: the true answer is in the reply ${total[key].right}/${answered.length}`,
        `REAL answers, ${name}: answerable but refused ${total[key].withheld}/${answered.length}`,
        `REAL answers, ${name}: unanswerable and refused ${total[key].refused}/${impossible.length}`,
      ].join("\n"));
    }
    if (judge) console.log(`REAL model verdicts: ${calls} new, ${remembered} from .data/, ${unchecked} unanswered`);
    expect(forSearch.length).toBe(RETRIEVAL_SAMPLE);
  }, 6_000_000);
});
