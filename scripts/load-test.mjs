// Load test of the built app on THIS machine, with SIMULATED providers and data.
//   pnpm build && pnpm loadtest
// It starts its own server and takes no address, so it cannot be aimed at a hosted site.
// --seconds N and --connections N change the load. --check sends 5 requests to each path,
// to show that the script works; its numbers mean nothing.
import { statSync } from "node:fs";
import { cpus, platform, release, totalmem } from "node:os";
import { DatabaseSync } from "node:sqlite";
import autocannon from "autocannon";
import { startStack } from "../integration/stack.mjs";

const option = (name, fallback) => {
  const at = process.argv.indexOf(`--${name}`);
  if (at < 0) return fallback;
  const value = Number(process.argv[at + 1]);
  if (!Number.isInteger(value) || value < 1) throw new Error(`--${name} needs a whole number above 0.`);
  return value;
};
const check = process.argv.includes("--check");
const seconds = option("seconds", 30);
const connections = check ? 1 : option("connections", 10);

const percentile = (sorted, share) => sorted[Math.max(0, Math.ceil(sorted.length * share) - 1)] ?? 0;

function run(url, headers, expectedStatus) {
  return new Promise((done, fail) => {
    const times = [];
    let wrong = 0;
    const instance = autocannon(
      { url, headers, connections, ...(check ? { amount: 5 } : { duration: seconds }) },
      (error, result) => {
        if (error) return fail(error);
        times.sort((a, b) => a - b);
        const failed = wrong + result.errors;
        done({
          requests: times.length,
          "req/s": check ? "-" : result.requests.average,
          "p50 ms": Number(percentile(times, 0.5).toFixed(1)),
          "p95 ms": Number(percentile(times, 0.95).toFixed(1)),
          "p99 ms": Number(percentile(times, 0.99).toFixed(1)),
          "error %": Number(((100 * failed) / Math.max(1, times.length + result.errors)).toFixed(2)),
        });
      },
    );
    instance.on("response", (_client, status, _bytes, time) => {
      times.push(time);
      if (status !== expectedStatus) wrong += 1;
    });
  });
}

const stack = await startStack({ port: 3170, fakePort: 3171 });
try {
  await stack.signIn();
  await stack.connectSources();
  for (const index of [0, 1, 2, 3]) await stack.buildQueue(index);

  const signedIn = await stack.call("/api/session", { method: "POST", body: { accessToken: stack.accessToken } });
  const cookie = signedIn.headers.getSetCookie()[0].split(";")[0];
  const { items } = await stack.ok("/api/queue");

  const database = new DatabaseSync(stack.databasePath, { readOnly: true });
  const tables = database.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%'").all();
  const rows = tables.reduce((sum, { name }) => sum + database.prepare(`SELECT COUNT(*) AS n FROM "${name}"`).get().n, 0);
  database.close();

  console.log(`Machine: ${cpus().length} CPUs (${cpus()[0].model.trim()}), ${(totalmem() / 2 ** 30).toFixed(1)} GiB, ${platform()} ${release()}, Node ${process.version}`);
  console.log(`Data (simulated): ${items.length} tasks, ${rows} rows in ${tables.length} tables, ${(statSync(stack.databasePath).size / 1024).toFixed(0)} KiB SQLite file`);
  console.log(`Load: ${connections} connections, ${check ? "5 requests" : `${seconds} s`} for each path. The load tool shares this machine.`);

  const results = {
    "GET /api/queue (signed in)": await run(`${stack.origin}/api/queue`, { cookie }, 200),
    "GET /api/queue/brief (signed in)": await run(`${stack.origin}/api/queue/brief`, { cookie }, 200),
    "GET /api/queue (anonymous, must be 401)": await run(`${stack.origin}/api/queue`, {}, 401),
  };
  console.table(results);
  if (check && Object.values(results).some((result) => result["error %"] !== 0)) process.exitCode = 1;
} finally {
  await stack.stop();
}
