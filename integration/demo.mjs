// One command to try the app with SIMULATED data and SIMULATED providers. No account,
// key or network call to a provider is needed.  pnpm demo:simulated
import { spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import { startStack } from "./stack.mjs";

if (!existsSync(".next/BUILD_ID")) {
  const build = spawnSync(process.execPath, ["node_modules/next/dist/bin/next", "build", "--webpack"], { stdio: "inherit" });
  if (build.status !== 0) process.exit(build.status ?? 1);
}

const port = Number(process.env.PORT ?? 3100);
const stack = await startStack({ port, fakePort: 3190 });
await stack.signIn();
await stack.connectSources();
for (const index of [0, 1, 2, 3]) await stack.buildQueue(index);
stack.backdateBuilds();
await stack.connectLinear();

console.log(`
QueueProof runs with SIMULATED data.

  Open       ${stack.origin}/owner
  Owner key  ${stack.accessToken}   (made for this run only)
  Then open  ${stack.origin}/queue

The fake Linear is already connected. Data: ${stack.databasePath}
Press Ctrl+C to stop.`);

for (const signal of ["SIGINT", "SIGTERM"]) {
  process.once(signal, () => void stack.stop().then(() => process.exit(0)));
}
// `--check` proves that the demo comes up, then stops.
if (process.argv.includes("--check")) {
  const { items } = await stack.ok("/api/queue");
  const history = await stack.ok("/api/queue/history");
  console.log(`CHECK ok: ${items.length} tasks, ${history.builds.length} builds, ${history.series.length} chart lines.`);
  await stack.stop();
  process.exit(0);
}
