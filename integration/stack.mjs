// Start the built app against the fake providers, and seed it through its own HTTP API.
// Needs `pnpm build` first. All data is simulated.
import { spawn, spawnSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { mkdirSync, rmSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { DatabaseSync } from "node:sqlite";
import { createFakeProviders, FAKE_LINEAR, serveFakeProviders } from "./fakes/providers.mjs";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");

const reachable = async (url) => {
  try {
    await fetch(url, { signal: AbortSignal.timeout(2_000) });
    return true;
  } catch {
    return false;
  }
};

/** Delete all tables of a LOCAL libSQL server, so that each run starts empty. */
async function emptyLibsql(url) {
  if (!/^http:\/\/(127\.0\.0\.1|localhost):\d+$/.test(url)) throw new Error("Only a local libSQL server is emptied.");
  const pipeline = async (sql) => {
    const response = await fetch(`${url}/v2/pipeline`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ requests: [{ type: "execute", stmt: { sql } }, { type: "close" }] }),
    });
    return (await response.json()).results[0].response.result;
  };
  const tables = await pipeline("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%'");
  for (const [{ value }] of tables.rows) await pipeline(`DROP TABLE "${value}"`);
}

/**
 * @param {{ port?: number, fakePort?: number, libsqlUrl?: string, dataDir?: string,
 *   extraEnv?: Record<string, string>, keepData?: boolean }} [options]
 *   extraEnv replaces server variables. keepData keeps the SQLite file of the last run on
 *   this port, so that a test can restart the server on the same data.
 */
export async function startStack({ port = 3100, fakePort = 3190, libsqlUrl = "", dataDir = join(root, ".data"), extraEnv = {}, keepData = false } = {}) {
  const origin = `http://localhost:${port}`;
  // A stale server on this port would answer the checks in place of the new one.
  if (await reachable(origin)) throw new Error(`Port ${port} is already in use. Stop that server first.`);
  const fake = createFakeProviders();
  const fakeServer = await serveFakeProviders(fake, fakePort);

  const databasePath = join(dataDir, `simulated-${port}.db`);
  if (libsqlUrl) await emptyLibsql(libsqlUrl);
  else {
    mkdirSync(dataDir, { recursive: true });
    if (!keepData) rmSync(databasePath, { force: true });
  }

  const accessToken = randomBytes(24).toString("base64url");
  const env = {
    ...process.env,
    NODE_ENV: "production",
    QUEUEPROOF_FAKE_PROVIDERS: `http://127.0.0.1:${fakePort}`,
    QUEUEPROOF_ENCRYPTION_KEY: randomBytes(32).toString("base64"),
    QUEUEPROOF_ACCESS_TOKEN: accessToken,
    QUEUEPROOF_PUBLIC_ACCESS: "false",
    QUEUEPROOF_AUTH_MODE: "legacy",
    QUEUEPROOF_LEGACY_OWNER_SIGNIN: "true",
    LINEAR_OAUTH_CLIENT_ID: FAKE_LINEAR.clientId,
    LINEAR_OAUTH_CLIENT_SECRET: FAKE_LINEAR.clientSecret,
    LINEAR_OAUTH_REDIRECT_URI: `${origin}/api/integrations/linear/callback`,
    LINEAR_API_KEY: "",
    TURSO_DATABASE_URL: libsqlUrl,
    TURSO_AUTH_TOKEN: libsqlUrl ? "local-server-has-no-auth" : "",
    QUEUEPROOF_SQLITE_PATH: libsqlUrl ? "" : databasePath,
    ...extraEnv,
  };
  const server = spawn(
    process.execPath,
    ["--import", pathToFileURL(join(root, "integration/fakes/preload.mjs")).href,
      join(root, "node_modules/next/dist/bin/next"), "start", "-p", String(port)],
    { cwd: root, env, stdio: ["ignore", "pipe", "pipe"] },
  );
  let log = "";
  for (const stream of [server.stdout, server.stderr]) stream.on("data", (chunk) => { log += chunk; });

  const stop = async () => {
    if (server.exitCode === null && server.signalCode === null) {
      // Wait for the exit, or the next server on this port meets the old one.
      const exited = new Promise((done) => server.once("exit", done));
      // Windows keeps the worker processes alive unless the whole tree stops.
      if (process.platform === "win32") spawnSync("taskkill", ["/pid", String(server.pid), "/T", "/F"]);
      else server.kill("SIGTERM");
      await exited;
    }
    // Drop keep-alive sockets first, or close() waits for them.
    const closed = new Promise((done) => fakeServer.close(done));
    fakeServer.closeAllConnections();
    await closed;
  };

  for (let attempt = 0; attempt < 120 && !(await reachable(`${origin}/api/health/live`)); attempt += 1) {
    if (server.exitCode !== null) break;
    await new Promise((done) => setTimeout(done, 500));
  }
  if (server.exitCode !== null || !(await reachable(origin))) {
    await stop();
    throw new Error(`The app did not start.\n${log}`);
  }

  let cookie = "";
  /**
   * @param {string} path
   * @param {{ method?: string, body?: unknown, headers?: Record<string, string> }} [options]
   */
  const call = (path, { method = "GET", body, headers = {} } = {}) => fetch(`${origin}${path}`, {
    method,
    redirect: "manual",
    headers: { cookie, ...(body ? { "Content-Type": "application/json" } : {}), ...headers },
    body: body ? JSON.stringify(body) : undefined,
    signal: AbortSignal.timeout(60_000),
  });
  /** @param {string} path @param {{ method?: string, body?: unknown }} [options] */
  const ok = async (path, options) => {
    const response = await call(path, options);
    const data = await response.json();
    if (!response.ok) throw new Error(`${options?.method ?? "GET"} ${path} -> ${response.status} ${JSON.stringify(data)}`);
    return data;
  };

  const signIn = async () => {
    const response = await call("/api/session", { method: "POST", body: { accessToken } });
    if (!response.ok) throw new Error(`Sign-in failed (${response.status}). Is another app on port ${port}?`);
    cookie = response.headers.getSetCookie()[0].split(";")[0];
  };

  /** Workspace, HydraDB account and verified connectors, all through the public API. */
  const connectSources = async () => {
    // 409 means that a test made the workspace itself.
    const made = await call("/api/workspace", { method: "POST", body: { name: "Simulated team" } });
    if (!made.ok && made.status !== 409) throw new Error(`Workspace was not created (${made.status}).`);
    await ok("/api/hydradb/configure", { method: "POST", body: { apiKey: "simulated-key-not-real" } });
    await ok("/api/hydradb/connectors", {
      method: "POST", body: { connectorIds: fake.providers().map((provider) => `sim-${provider}`) },
    });
    const { connectors } = await ok("/api/connectors");
    for (const connector of connectors) await ok(`/api/connectors/${connector.id}/verify`, { method: "POST" });
  };

  const buildQueue = (index) => {
    fake.state.records = fake.builds[index];
    return ok("/api/queue", { method: "POST" });
  };

  /** Spread the simulated builds over past days. SQLite only. */
  const backdateBuilds = () => {
    const database = new DatabaseSync(databasePath);
    const runs = database.prepare("SELECT id FROM ranking_runs ORDER BY completed_at").all();
    const update = database.prepare("UPDATE ranking_runs SET completed_at = ?, started_at = ? WHERE id = ?");
    runs.forEach((run, index) => {
      const asOf = new Date(Date.now() - (runs.length - 1 - index) * 86_400_000).toISOString();
      update.run(asOf, asOf, run.id);
    });
    database.close();
  };

  /** The OAuth round trip that a browser does. */
  const connectLinear = async () => {
    const start = await call("/api/integrations/linear/start");
    const consent = await (await fake.fetch(start.headers.get("location").replace("linear.app", "api.linear.app"))).text();
    const back = new URL(consent.match(/href="([^"]+)"/)[1].replaceAll("&amp;", "&"));
    const callback = await call(`${back.pathname}${back.search}`);
    return { authorizeUrl: start.headers.get("location"), callbackPath: `${back.pathname}${back.search}`, location: callback.headers.get("location") };
  };

  return { origin, accessToken, env, fake, databasePath, call, ok, signIn, connectSources, buildQueue, backdateBuilds, connectLinear, stop, log: () => log };
}
