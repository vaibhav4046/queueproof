// Run the browser flow test. A script, because `VAR=x cmd` does not work on Windows.
import { spawnSync } from "node:child_process";

const result = spawnSync(
  process.execPath,
  ["node_modules/vitest/vitest.mjs", "run", "--config", "integration/vitest.config.ts", "--disableConsoleIntercept"],
  { stdio: "inherit", env: { ...process.env, QP_FLOW: "1" } },
);
process.exit(result.status ?? 1);
