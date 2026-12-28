// Measure the model judge. It costs money.  pnpm eval:judge
// QP_JUDGE_SET limits it to one set, for example "development".
import { spawnSync } from "node:child_process";

const result = spawnSync(process.execPath,
  ["node_modules/vitest/vitest.mjs", "run", "--config", "vitest.config.ts", "tests/judge-eval.test.ts", "--disableConsoleIntercept"],
  // NODE_USE_ENV_PROXY lets the request pass a proxy that the machine sets.
  { stdio: "inherit", env: { ...process.env, QP_JUDGE_EVAL: "1", NODE_USE_ENV_PROXY: "1" } });
process.exit(result.status ?? 1);
