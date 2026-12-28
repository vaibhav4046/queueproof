/**
 * The API of the built app, over HTTP, on a real database.
 * Default: a SQLite file. With QP_LIBSQL_URL: a libSQL server, which is the production
 * storage path. The providers are fakes and all data is simulated.
 */
import { execFile } from "node:child_process";
import { DatabaseSync } from "node:sqlite";
import { promisify } from "node:util";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { readAskStream, type AskStreamEvent } from "../lib/ask-stream";
import { startStack } from "./stack.mjs";

type Stack = Awaited<ReturnType<typeof startStack>>;
type Item = {
  packetId: string; title: string; finalScore: number;
  triage: { state: string; version: number; changedSinceDecision: boolean };
  packet: { evidence: Array<{ sourceId: string }> };
};

const libsqlUrl = process.env.QP_LIBSQL_URL ?? "";
let stack: Stack;

const queue = async () => (await stack.ok("/api/queue")).items as Item[];
const item = (items: Item[], text: string) => {
  const found = items.find((entry) => entry.title.includes(text));
  if (!found) throw new Error(`No task matches "${text}": ${items.map((entry) => entry.title).join(" | ")}`);
  return found;
};
const mark = (packetId: string, state: "open" | "done", expectedVersion: number) =>
  stack.call("/api/queue/triage", { method: "PATCH", body: { packetId, state, expectedVersion } });

describe(`API on ${libsqlUrl ? "a libSQL server" : "a SQLite file"}`, () => {
  beforeAll(async () => {
    stack = await startStack({ port: 3110, fakePort: 3191, libsqlUrl });
  });
  afterAll(async () => {
    await stack?.stop();
  });

  it("refuses anonymous callers on the new routes", async () => {
    for (const path of ["/api/queue/history", "/api/integrations/linear", "/api/integrations/linear/start"]) {
      expect((await stack.call(path)).status, path).toBe(401);
    }
    expect((await mark("packet_x", "done", 0)).status).toBe(401);
  });

  it("connects the simulated sources and builds a queue", async () => {
    await stack.signIn();
    await stack.connectSources();
    await stack.buildQueue(0);
    expect((await queue()).length).toBeGreaterThanOrEqual(3);
    expect(stack.fake.state.queryCount).toBeGreaterThan(0);
  });

  it("rejects a write with a stale version and reports the current state", async () => {
    const task = item(await queue(), "Billing export");
    expect((await mark(task.packetId, "done", 0)).status).toBe(200);
    const stale = await mark(task.packetId, "open", 0);
    expect(stale.status).toBe(409);
    expect((await stale.json()).current).toMatchObject({ state: "done", version: 1 });
    expect((await mark("packet_missing", "done", 0)).status).toBe(404);
    expect((await mark(task.packetId, "done", -1)).status).toBe(400);
  });

  it("lets exactly one of 25 concurrent writes win", async () => {
    const task = item(await queue(), "Northwind renewal");
    const statuses = await Promise.all(Array.from({ length: 25 }, () => mark(task.packetId, "done", 0).then((r) => r.status)));
    const wins = statuses.filter((status) => status === 200).length;
    console.log(`MEASURED concurrency: 25 parallel writes -> ${wins} accepted, ${statuses.filter((s) => s === 409).length} rejected (409)`);
    expect(wins).toBe(1);
    expect(statuses.filter((status) => status === 409)).toHaveLength(24);
    expect(item(await queue(), "Northwind renewal").triage.version).toBe(1);
  });

  it("carries a mark over a rebuild and reopens it when new evidence arrives", async () => {
    const auth = item(await queue(), "AUTH-41");
    expect((await mark(auth.packetId, "done", 0)).status).toBe(200);

    await stack.buildQueue(1);
    const carried = item(await queue(), "AUTH-41");
    expect(carried.packetId).not.toBe(auth.packetId);
    expect(carried.triage).toMatchObject({ state: "done", changedSinceDecision: false });
    expect((await mark(auth.packetId, "open", 1)).status).toBe(409);

    await stack.buildQueue(2);
    const reopened = (await queue()).find((entry) => entry.triage.changedSinceDecision);
    expect(reopened?.title).toContain("AUTH-41");
    expect(reopened?.triage.state).toBe("open");
  });

  it("returns a score history where each number has a source and an as-of time", async () => {
    await stack.buildQueue(3);
    const history = await stack.ok("/api/queue/history");
    expect(history.builds).toHaveLength(4);
    expect(history.simulated).toBe(true);
    expect(history.series.length).toBeGreaterThan(0);
    expect(history.series.length).toBeLessThanOrEqual(5);
    for (const series of history.series) {
      for (const point of series.points) {
        expect(Number.isFinite(point.score)).toBe(true);
        expect(history.builds).toContain(point.asOf);
        expect(point.source.title).toContain("simulated");
        expect(point.source.provider).toMatch(/slack|linear|github/);
        expect(point.source.recordedAt).toBeTruthy();
      }
    }
    expect(Math.max(...history.series.map((series: { points: unknown[] }) => series.points.length))).toBe(4);
  });

  it("streams each HydraDB call while the provider is still working", async () => {
    let release!: () => void;
    stack.fake.state.gate = new Promise<void>((resolve) => { release = resolve; });
    const response = await stack.call("/api/ask", {
      method: "POST",
      body: { question: "Who will ship the AUTH-41 fix?", mode: "fast" },
      headers: { Accept: "application/x-ndjson" },
    });
    expect(response.headers.get("content-type")).toContain("application/x-ndjson");

    const events: AskStreamEvent[] = [];
    let firstCall!: () => void;
    const sawFirstCall = new Promise<void>((resolve) => { firstCall = resolve; });
    const finished = readAskStream(response.body!, (event) => {
      events.push(event);
      if (event.type === "tool_call") firstCall();
    });
    // The provider has not answered. A buffered response would never pass this line.
    await sawFirstCall;
    expect(events.some((event) => event.type === "tool_result")).toBe(false);
    release();
    stack.fake.state.gate = null;

    const result = await finished;
    expect(result.status).toBe(200);
    expect(JSON.stringify(result.body)).toContain("AUTH-41");
    expect(events.filter((event) => event.type === "tool_result").length)
      .toBe(events.filter((event) => event.type === "tool_call").length);
  });

  it("keeps the plain JSON answer and sends errors through the stream", async () => {
    const plain = await stack.call("/api/ask", { method: "POST", body: { question: "Who will ship the AUTH-41 fix?", mode: "fast" } });
    expect(plain.headers.get("content-type")).toContain("application/json");
    expect((await plain.json()).ok).toBe(true);

    const empty = await stack.call("/api/ask", { method: "POST", body: { question: "" }, headers: { Accept: "application/x-ndjson" } });
    const result = await readAskStream(empty.body!, () => {});
    expect(result.status).toBe(400);
  });

  it("connects Linear with OAuth and refuses a replayed or forged callback", async () => {
    expect((await stack.ok("/api/integrations/linear")).status).toBe("not_connected");
    const flow = await stack.connectLinear();
    const authorize = new URL(flow.authorizeUrl!);
    expect(authorize.origin + authorize.pathname).toBe("https://linear.app/oauth/authorize");
    expect(authorize.searchParams.get("scope")).toBe("read,issues:create");
    expect(authorize.searchParams.get("code_challenge_method")).toBe("S256");
    expect(authorize.searchParams.has("client_secret")).toBe(false);
    expect(flow.location).toBe(`${stack.origin}/approvals?linear=connected`);

    expect((await stack.call(flow.callbackPath)).headers.get("location")).toContain("linear=failed");
    const forged = await stack.call("/api/integrations/linear/callback?code=x&state=not-ours");
    expect(forged.headers.get("location")).toContain("linear=failed");
    const status = await stack.ok("/api/integrations/linear");
    expect(status).toMatchObject({ status: "connected", scope: "read issues:create" });
    expect(JSON.stringify(status)).not.toContain("sim_access_");
  });

  it.runIf(!libsqlUrl)("stores only encrypted tokens", () => {
    const database = new DatabaseSync(stack.databasePath, { readOnly: true });
    const stored = JSON.stringify(database.prepare("SELECT * FROM linear_connections").all());
    database.close();
    expect(stored).toContain("ciphertext");
    expect(stored).not.toContain("sim_access_");
    expect(stored).not.toContain("sim_refresh_");
  });

  const propose = async (title: string) => {
    const task = item(await queue(), title);
    return stack.ok("/api/actions", {
      method: "POST",
      body: {
        commitment: { id: `c-${title}`, summary: `Follow up: ${title}`, evidenceIds: [task.packet.evidence[0]!.sourceId] },
        teamId: "simulated-team",
      },
    });
  };

  it("creates the approved issue once with the workspace's token", async () => {
    const { proposalId } = await propose("Billing export");
    const [first, second] = await Promise.all([1, 2].map(() =>
      stack.call(`/api/actions/${proposalId}/approve`, { method: "POST" }).then((r) => r.json())));
    expect([first.executed, second.executed].filter(Boolean)).toHaveLength(1);
    expect(stack.fake.state.issues).toHaveLength(1);
  });

  it("refreshes an expired token, and asks to reconnect when Linear refuses", async () => {
    stack.fake.state.expiresIn = 1;
    await stack.connectLinear();
    const { proposalId } = await propose("Northwind renewal");
    const approved = await stack.ok(`/api/actions/${proposalId}/approve`, { method: "POST" });
    expect(approved.executed).toBe(true);
    expect(stack.fake.state.refreshCount).toBeGreaterThan(0);

    stack.fake.state.refreshTokens.clear();
    const next = await propose("Status page");
    const refused = await stack.ok(`/api/actions/${next.proposalId}/approve`, { method: "POST" });
    expect(refused).toMatchObject({ approved: true, executed: false });
    expect((await stack.ok("/api/integrations/linear")).status).toBe("reauthorize_required");
  });

  it("revokes at Linear and forgets the token on disconnect", async () => {
    stack.fake.state.expiresIn = 86_400;
    await stack.connectLinear();
    const result = await stack.ok("/api/integrations/linear", { method: "DELETE" });
    expect(result.revoked).toBe(true);
    expect(stack.fake.state.revoked).toContain("refresh_token");
    expect((await stack.ok("/api/integrations/linear")).status).toBe("not_connected");
  });

  it("writes the daily brief for the owner only, as JSON and as a file", async () => {
    const data = await stack.ok("/api/queue/brief");
    expect(data.brief.sections.map((section: { id: string }) => section.id)).toEqual(["first", "then", "changed", "missing", "waiting", "done"]);
    expect(data.markdown).toContain("**SIMULATED DATA.**");
    const file = await stack.call("/api/queue/brief?format=markdown");
    expect(file.headers.get("content-type")).toContain("text/markdown");
    expect(file.headers.get("content-disposition")).toMatch(/attachment; filename="queueproof-brief-\d{4}-\d{2}-\d{2}\.md"/);
    expect(await file.text()).toBe(data.markdown);
    expect((await fetch(`${stack.origin}/api/queue/brief`)).status).toBe(401);
  });

  it("names a source that failed in the last build", async () => {
    stack.fake.state.fault = (connectorId) => connectorId === "sim-github"
      ? new Response('{"code":"INTERNAL","message":"Simulated"}', { status: 500 }) : null;
    try {
      await stack.ok("/api/queue", { method: "POST" });
    } finally {
      stack.fake.state.fault = null;
    }
    expect((await stack.ok("/api/queue")).unansweredSources).toEqual(["github"]);
    expect((await stack.ok("/api/queue/brief")).brief.warnings[0]).toContain("github did not answer");
  });


  it("gives an AI agent the daily brief over MCP, through the command line tool", async () => {
    const { token } = await stack.ok("/api/mcp-tokens", { method: "POST", body: { clientType: "codex", scopes: ["queueproof:read"] } });
    const { stdout } = await promisify(execFile)(process.execPath, ["cli/queueproof.mjs", "--url", stack.origin, "brief"],
      { env: { ...process.env, QUEUEPROOF_MCP_TOKEN: token } });
    expect(stdout).toContain("# QueueProof daily brief");
    expect(stdout).toContain("## Do first");
  });

});

describe("the answer check, when its three settings are present", () => {
  let checked: Stack;
  beforeAll(async () => {
    checked = await startStack({ port: 3111, fakePort: 3198, extraEnv: {
      QUEUEPROOF_JUDGE_URL: "https://simulated.model.example/v1",
      QUEUEPROOF_JUDGE_MODEL: "simulated",
      QUEUEPROOF_JUDGE_API_KEY: "not-a-real-key",
    } });
    await checked.signIn();
    await checked.connectSources();
  });
  afterAll(() => checked.stop());

  const ask = async (question: string) => (await checked.ok("/api/ask", { method: "POST", body: { question, mode: "fast" } }));

  it("withholds an answer that the model says is not in the records, and keeps the others", async () => {
    const kept = await ask("Who will ship the AUTH-41 fix?");
    expect(kept.validation).toMatchObject({ judge: { status: "judged", answerable: true } });
    expect(kept.answer).toContain("Priya");

    const withheld = await ask("What salary does Priya get for the AUTH-41 fix?");
    expect(withheld.validation).toMatchObject({ status: "abstained", judge: { answerable: false } });
    expect(withheld.citations).toEqual([]);
    expect(withheld.missingInformation).toEqual(["The answer check found that the cited records do not state what was asked."]);
    expect(checked.fake.state.judged).toHaveLength(2);
  });
});
