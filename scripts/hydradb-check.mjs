// Step 2 of https://docs.hydradb.com/agents.md: store one sentence and find it again.
//   pnpm hydradb:check      reads HYDRADB_API_KEY and HYDRADB_DATABASE from .env.local
// It writes one test sentence to the database, into its own collection.
const { HYDRADB_API_KEY: key, HYDRADB_DATABASE: database } = process.env;
if (!key || !database) {
  console.error("Set HYDRADB_API_KEY and HYDRADB_DATABASE in .env.local. See https://docs.hydradb.com/agents.md");
  process.exit(1);
}
const collection = "setup-check";

async function call(path, body) {
  const response = await fetch(`https://api.hydradb.com${path}`, {
    method: body ? "POST" : "GET",
    headers: { Authorization: `Bearer ${key}`, "API-Version": "2", ...(body ? { "Content-Type": "application/json" } : {}) },
    body: body ? JSON.stringify(body) : undefined,
    signal: AbortSignal.timeout(20_000),
  });
  const reply = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(`${path} returned HTTP ${response.status}: ${reply.error?.message ?? "no message"}`);
  return reply;
}
/** Try for up to a minute. A new database and a new record need a moment. */
async function until(what, check) {
  for (let attempt = 0; attempt < 30; attempt += 1) {
    const value = await check();
    if (value) return value;
    await new Promise((done) => setTimeout(done, 2_000));
  }
  throw new Error(`${what} did not happen within a minute.`);
}

const sentence = "Setup check: the refund window is 30 days.";
await until("The database became ready", async () =>
  JSON.stringify(await call(`/databases/status?database=${encodeURIComponent(database)}`)).includes('"ready_for_ingestion":true'));
await call("/context/ingest", { database, collection, context: [{ text: sentence }] });
const found = await until("The sentence was found", async () => {
  const reply = await call("/query", { database, collection, type: "all", query: "How long is the refund window?" });
  return reply.data?.chunks?.find((chunk) => String(chunk.chunk_content).includes("30 days"));
});
console.log(`HydraDB works. Stored one sentence in "${database}" and found it: "${found.chunk_content}"`);
