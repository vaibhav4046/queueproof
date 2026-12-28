// One command that runs the committed measurements and prints their scores, good and bad.
//   pnpm scorecard        the offline measurements (no build, no browser)
//   pnpm scorecard --ui   also the screen, keyboard and pointer checks (runs a build)
// It reads each number from the output of the command that measures it. If that command
// fails, the row says FAILED, not a number. A number that it cannot find is NOT FOUND.
// In both cases the script exits with 1.
import { spawnSync } from "node:child_process";
import { existsSync, readFileSync, rmSync, writeFileSync } from "node:fs";

const vitest = (...args) => ["node_modules/vitest/vitest.mjs", "run", ...args];
const unit = (file) => vitest("--config", "vitest.config.ts", file, "--disableConsoleIntercept", "--reporter=default");

function run(args, env = {}) {
  const result = spawnSync(process.execPath, args, { encoding: "utf8", env: { ...process.env, ...env }, maxBuffer: 64 * 1024 * 1024 });
  const output = `${result.stdout}\n${result.stderr}`;
  // Name what failed. Without this a failure inside the captured output is lost.
  if (result.status !== 0) console.error(output.split("\n").filter((line) => /×|FAIL |Error:|@(320|1280)/.test(line)).slice(0, 40).join("\n"));
  return { ok: result.status === 0, output };
}

const rows = [];
let failed = false;
function score(result, area, pattern, text, command) {
  const match = result.output.match(pattern);
  if (!match || !result.ok) failed = true;
  // A count from a failed run says what was tried, not what passed.
  rows.push([area, !result.ok ? "FAILED" : match ? text(match) : "NOT FOUND", command]);
}

const carry = run(unit("tests/carryover-eval.test.ts"));
score(carry, "Done mark kept or reopened correctly", /evidence fingerprint\s+correct (\d+\/\d+), hid new evidence (\d+)/,
  (m) => `${m[1]} cases, ${m[2]} hid new evidence`, "pnpm eval:carryover");

const reliability = run(unit("tests/reliability-eval.test.ts"));
score(reliability, "Same queue for any record order", /(\d+) builds, records in \d+ orders -> (\d+) distinct queue/,
  (m) => `${m[1]} builds gave ${m[2]} distinct queue`, "pnpm eval:reliability");
score(reliability, "Source faults that are visible or harmless", /source faults: (\d+\/\d+) visible or harmless, (\d+) silent/,
  (m) => `${m[1]}, ${m[2]} silent`, "pnpm eval:reliability");
score(reliability, "Records with orders removed by the filter", /(\d+) tried, (\d+) removed by the filter/,
  (m) => `${m[2]}/${m[1]} (weak: a keyword filter)`, "pnpm eval:reliability");
score(reliability, "Actions that those records caused", /(\d+) marks, proposals or external actions made/,
  (m) => m[1], "pnpm eval:reliability");

const rag = run(unit("tests/rag-eval.test.ts"));
score(rag, "Search: recall@5 on 30 questions", /retrieval recall@5\s+([\d.]+)/, (m) => m[1], "pnpm eval:rag");
score(rag, "Search: answers with all facts", /answers with all facts\s+(\d+\/\d+)/, (m) => m[1], "pnpm eval:rag");
score(rag, "Search: cited sources that are correct", /citation precision\s+([\d.]+)/, (m) => `${m[1]} (weak)`, "pnpm eval:rag");
score(rag, "Search: refuses what it cannot answer", /correct abstention\s+(\d+\/\d+)/, (m) => `${m[1]} (BAD)`, "pnpm eval:rag");
// Questions written by someone who had not read the answering code, and not used to tune it.
score(rag, "New questions: answers with all facts", /held-out answers with all facts\s+(\d+\/\d+)/, (m) => m[1], "pnpm eval:rag");
score(rag, "New questions: refuses what it cannot answer", /held-out correct abstention\s+(\d+\/\d+)/, (m) => `${m[1]} (BAD)`, "pnpm eval:rag");

// The router benchmark rewrites committed report files. Put them back.
const reports = ["BENCHMARK_REPORT.md", "evals/results/results.json", "evals/results/results.csv"];
const saved = reports.map((file) => [file, existsSync(file) ? readFileSync(file) : null]);
const router = run(["--experimental-strip-types", "scripts/run-evals.mjs", "--fixture"]);
for (const [file, content] of saved) {
  if (content) writeFileSync(file, content);
  else rmSync(file, { force: true });
}
score(router, "Router picks the expected mode", /router mode accuracy\s+(\d+\/\d+)/, (m) => `${m[1]} (fixed cases)`, "pnpm benchmark:router");

if (process.argv.includes("--ui")) {
  const build = run(["node_modules/next/dist/bin/next", "build", "--webpack"]);
  const ui = build.ok ? run(vitest("--config", "integration/vitest.config.ts", "--disableConsoleIntercept"), { QP_FLOW: "1" }) : build;
  const counts = [...ui.output.matchAll(/SWEEP \w+: (\d+) at 320 px, (\d+) at 1280 px/g)];
  const states = counts.reduce((total, m) => total + Number(m[1]) + Number(m[2]), 0);
  score(ui, "Screen states with no accessibility or layout fault", /SWEEP /, () => `${states}/${states}`, "pnpm test:flow");
  score(ui, "Keyboard focus stops that can be seen", /KEYBOARD (\d+) focus stops/, (m) => `${m[1]}/${m[1]}`, "pnpm test:flow");
  score(ui, "Controls readable under the pointer", /POINTER (\d+) controls/, (m) => `${m[1]}/${m[1]}`, "pnpm test:flow");
}

console.log("\nQueueProof scorecard. All records and providers are SIMULATED.\n");
console.log("| Measure | Score | Command |");
console.log("| --- | --- | --- |");
for (const [area, value, command] of rows) console.log(`| ${area} | ${value} | \`${command}\` |`);
if (failed) {
  console.error("\nA measurement failed or its number was not found. Run that command to see why.");
  process.exit(1);
}
