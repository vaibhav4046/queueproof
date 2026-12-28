// Measure a rule that was tried and not kept: apply its patch, run the search
// evaluation, and take the patch out again.  pnpm eval:abstention-experiment
import { spawnSync } from "node:child_process";

const patch = "evals/experiments/word-coverage-rule.patch";
const git = (...args) => spawnSync("git", ["apply", ...args, patch], { stdio: "inherit" }).status;

// Refuses to start if the code moved on, and changes nothing in that case.
if (git("--check") !== 0 || git() !== 0) {
  console.error("The patch does not fit the current code. The recorded result is in evals/experiments/README.md.");
  process.exit(1);
}
let status = 1;
try {
  status = spawnSync(process.execPath, ["node_modules/vitest/vitest.mjs", "run", "--config", "vitest.config.ts",
    "tests/rag-eval.test.ts", "--disableConsoleIntercept", "-t", "meets the recorded floors|held-out"], { stdio: "inherit" }).status ?? 1;
} finally {
  git("-R");
}
// The floors test may fail with the rule applied: that is part of the result, not an error.
process.exit(status === null ? 1 : 0);
