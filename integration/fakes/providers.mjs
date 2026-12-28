// SIMULATED DATA AND SIMULATED PROVIDERS. No record, person or company here is real.
// A fake HydraDB (retrieval) and a fake Linear (OAuth and GraphQL) for tests and the demo.
import { createHash, randomUUID } from "node:crypto";
import { createServer } from "node:http";

export const FAKE_LINEAR = {
  clientId: "simulated-client-id",
  clientSecret: "simulated-client-secret-not-real",
};

const hoursAgo = (hours) => new Date(Date.now() - hours * 3_600_000).toISOString();

const record = (id, provider, title, excerpt, hours, metadata = {}) => ({
  id, provider, title: `${title} (simulated)`, excerpt, timestamp: hoursAgo(hours),
  chunkId: `${id}-chunk-1`, metadata: /** @type {Record<string, unknown>} */ ({ simulated: true, ...metadata }),
});

/** The evidence that each build sees. Later builds add and change records. */
export function simulatedBuilds() {
  const auth = record("LIN-41", "linear", "AUTH-41 token refresh",
    "Priya will ship the AUTH-41 token refresh fix before Friday.", 96,
    { assignee_name: "Priya (simulated)", status: "In Progress" });
  const billing = record("GH-7", "github", "Billing export review",
    "Please review the invoice export pull request for the finance team.", 80);
  const renewal = record("SL-9", "slack", "Northwind renewal note",
    "Marco will send the renewal quote to the Northwind customer this week.", 60);
  const webhook = record("SL-12", "slack", "Payment webhook incident",
    "We will investigate the payment webhook incident today, a customer is blocked.", 40);
  const escalation = record("SL-15", "slack", "AUTH-41 escalation",
    "AUTH-41 is still blocking the Northwind customer and the deadline is urgent today.", 20);
  const dashboard = record("GH-11", "github", "Status page follow-up",
    "Please update the status page runbook after the outage review.", 8);

  return [
    [auth, billing, renewal],
    [auth, billing, renewal, webhook],
    [auth, billing, renewal, webhook, escalation],
    [auth, billing, renewal, webhook, escalation, dashboard],
  ];
}

const json = (body, status = 200) => new Response(JSON.stringify(body), {
  status, headers: { "Content-Type": "application/json", "x-request-id": `sim-${randomUUID()}` },
});

export function createFakeProviders() {
  const builds = simulatedBuilds();
  const state = {
    records: builds[0],
    /** Set to a promise to hold retrieval answers. Used to prove that the stream is live. */
    gate: /** @type {Promise<void> | null} */ (null),
    queryCount: 0,
    /** Questions that the simulated model was asked. */
    judged: /** @type {string[]} */ ([]),
    /** Answers a retrieval call with a fault. Return null to answer as normal. */
    fault: /** @type {null | ((connectorId: string | undefined) => Response | null)} */ (null),
    codes: new Map(),
    accessTokens: new Set(),
    refreshTokens: new Set(),
    /** Access-token lifetime in seconds. A small value forces a refresh. */
    expiresIn: 86_400,
    issues: [],
    refreshCount: 0,
    revoked: [],
  };
  const providers = () => [...new Set(builds.flat().map((item) => item.provider))].sort();
  const connector = (provider) => ({
    connector_id: `sim-${provider}`, provider, name: `${provider} (simulated)`, database: "work",
    sync_status: "synced", last_successful_sync_at: hoursAgo(1),
  });
  const issueTokens = () => {
    const access = `sim_access_${randomUUID()}`;
    const refresh = `sim_refresh_${randomUUID()}`;
    state.accessTokens.add(access);
    state.refreshTokens.add(refresh);
    return { access_token: access, refresh_token: refresh, token_type: "Bearer", expires_in: state.expiresIn, scope: "read issues:create" };
  };

  async function hydra(request, url) {
    if (url.pathname === "/databases") return json({ databases: ["work"] });
    if (url.pathname === "/connectors") return json({ connectors: providers().map(connector) });
    const match = url.pathname.match(/^\/connectors\/sim-([a-z]+)(\/resources)?$/);
    if (match) {
      return match[2]
        ? json({ resources: [{ resource_id: `sim-${match[1]}-resource`, provider_cursor: "sim-cursor" }] })
        : json(connector(match[1]));
    }
    if (url.pathname === "/query" && request.method === "POST") {
      const body = await request.json();
      state.queryCount += 1;
      if (state.gate) await state.gate;
      const wanted = body.metadata_filters?.connector_id;
      const faulted = state.fault?.(wanted);
      if (faulted) return faulted;
      const found = state.records.filter((item) => !wanted || `sim-${item.provider}` === wanted);
      return json({
        sources: found.map((item) => ({
          id: item.id, title: item.title, app_provider: item.provider, connector_id: `sim-${item.provider}`,
          timestamp: item.timestamp, url: `https://simulated.example/${item.id}`, metadata: item.metadata,
        })),
        chunks: found.map((item) => ({ id: item.id, chunk_id: item.chunkId, chunk_content: item.excerpt })),
      });
    }
    return json({ code: "NOT_FOUND", message: "Unknown simulated HydraDB route." }, 404);
  }

  async function linear(request, url) {
    // The browser step. Real Linear shows a consent page here.
    if (url.pathname === "/oauth/authorize") {
      const query = url.searchParams;
      if (query.get("client_id") !== FAKE_LINEAR.clientId) return json({ error: "invalid_client" }, 400);
      const code = `sim_code_${randomUUID()}`;
      state.codes.set(code, { redirectUri: query.get("redirect_uri"), challenge: query.get("code_challenge") });
      const back = new URL(query.get("redirect_uri"));
      back.searchParams.set("code", code);
      back.searchParams.set("state", query.get("state"));
      return new Response(
        `<!doctype html><html lang="en"><title>Simulated Linear consent</title><main><h1>Simulated Linear consent</h1><p>This is not Linear.</p><a href="${back.toString().replaceAll("&", "&amp;")}">Allow</a></main></html>`,
        { headers: { "Content-Type": "text/html; charset=utf-8" } },
      );
    }
    if (url.pathname === "/oauth/token") {
      const form = new URLSearchParams(await request.text());
      if (form.get("client_id") !== FAKE_LINEAR.clientId || form.get("client_secret") !== FAKE_LINEAR.clientSecret) {
        return json({ error: "invalid_client" }, 401);
      }
      if (form.get("grant_type") === "refresh_token") {
        if (!state.refreshTokens.delete(form.get("refresh_token"))) return json({ error: "invalid_grant" }, 400);
        state.refreshCount += 1;
        return json(issueTokens());
      }
      const grant = state.codes.get(form.get("code"));
      state.codes.delete(form.get("code"));
      const challenge = createHash("sha256").update(form.get("code_verifier") ?? "").digest("base64url");
      if (!grant || grant.redirectUri !== form.get("redirect_uri") || grant.challenge !== challenge) {
        return json({ error: "invalid_grant" }, 400);
      }
      return json(issueTokens());
    }
    if (url.pathname === "/oauth/revoke") {
      const form = new URLSearchParams(await request.text());
      state.revoked.push(form.get("token_type_hint"));
      state.refreshTokens.clear();
      state.accessTokens.clear();
      return json({});
    }
    if (url.pathname === "/graphql") {
      const token = (request.headers.get("authorization") ?? "").replace(/^Bearer /, "");
      if (!state.accessTokens.has(token)) return json({ errors: [{ message: "Authentication required" }] }, 401);
      const { variables } = await request.json();
      const number = state.issues.length + 1;
      state.issues.push(variables.input);
      return json({ data: { issueCreate: { success: true, issue: {
        id: `sim-issue-${number}`, identifier: `SIM-${number}`, url: `https://simulated.example/issue/SIM-${number}`,
      } } } });
    }
    return json({ error: "Unknown simulated Linear route." }, 404);
  }

  /** `fetch` for the real provider hosts. */
  async function handle(input, init) {
    const request = new Request(input, init);
    const url = new URL(request.url);
    // Supabase: only the public settings call that the sign-in page makes.
    if (url.hostname === "simulated.supabase.co") return json({ external: { google: true, github: true, email: true } });
    // A language model for the answer check. It refuses a question about a salary.
    if (url.hostname === "simulated.model.example") {
      const body = await request.json();
      const { question } = JSON.parse(body.messages[1].content);
      state.judged.push(question);
      // A question with this word meets a model provider that is down.
      if (/zebra/i.test(question)) return json({ error: "Simulated outage" }, 500);
      return json({ choices: [{ message: { content: JSON.stringify({ answerable: !/salary/i.test(question) }) } }], usage: { total_tokens: 1 } });
    }
    return url.hostname === "api.hydradb.com" ? hydra(request, url) : linear(request, url);
  }

  return { state, builds, fetch: handle, providers };
}

/** HTTP wrapper. The first path segment names the real host: /api.linear.app/graphql */
export function serveFakeProviders(fake, port) {
  const server = createServer((incoming, outgoing) => {
    void (async () => {
      const chunks = [];
      for await (const chunk of incoming) chunks.push(chunk);
      const [, host, ...path] = incoming.url.split("/");
      const response = await fake.fetch(`https://${host}/${path.join("/")}`, {
        method: incoming.method,
        headers: incoming.headers.authorization ? { authorization: incoming.headers.authorization } : {},
        body: chunks.length ? Buffer.concat(chunks) : undefined,
      });
      outgoing.writeHead(response.status, Object.fromEntries(response.headers));
      outgoing.end(Buffer.from(await response.arrayBuffer()));
    })().catch((error) => {
      outgoing.writeHead(500);
      outgoing.end(String(error));
    });
  });
  return new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(port, "127.0.0.1", () => resolve(server));
  });
}
