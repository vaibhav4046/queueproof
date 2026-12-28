// Measure search and answers on real public data.  pnpm eval:real
// Downloads SQuAD 2.0 dev (CC BY-SA 4.0) once into .data/, which git ignores.
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";

const url = "https://rajpurkar.github.io/SQuAD-explorer/dataset/dev-v2.0.json";
const file = ".data/squad/dev-v2.0.json";
const sha256 = "80a5225e94905956a6446d296ca1093975c4d3b3260f1d6c8f68bc2ab77182d8";

if (!existsSync(file)) {
  const response = await fetch(url);
  if (!response.ok) throw new Error(`Download failed: HTTP ${response.status}`);
  mkdirSync(".data/squad", { recursive: true });
  writeFileSync(file, Buffer.from(await response.arrayBuffer()));
}
if (createHash("sha256").update(readFileSync(file)).digest("hex") !== sha256) {
  throw new Error(`${file} is not the expected file. Delete it and run again.`);
}
const result = spawnSync(process.execPath,
  ["node_modules/vitest/vitest.mjs", "run", "--config", "evals/real/vitest.config.ts", "--disableConsoleIntercept"],
  { stdio: "inherit", env: { ...process.env, QP_REAL_EVAL: "1", QP_REAL_FILE: file, NODE_USE_ENV_PROXY: "1" } });
process.exit(result.status ?? 1);
