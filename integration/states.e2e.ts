/**
 * Every screen STATE (menus, dialogs, loading, empty, error, read-only), at desktop and
 * at 320 px. Each state waits for its own text, so a state that does not appear fails.
 * Providers and data are SIMULATED. Needs `pnpm build` and Google Chrome.
 */
import { spawnSync } from "node:child_process";
import { chromium, type Browser, type Page, type Route } from "playwright-core";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { check, summary, VIEWPORTS } from "./check";
import { CONNECTORS, DOCUMENTS, LAB, PROPOSALS } from "./fakes/screen-states";
import { startStack } from "./stack.mjs";

type Stack = Awaited<ReturnType<typeof startStack>>;
type State = {
  name: string;
  /** Brings the page to the state. A returned function releases a held call. */
  run: (page: Page) => Promise<unknown>;
  only?: number;
};

let browser: Browser;
const APP_ROUTES = ["/", "/demo", "/queue", "/approvals", "/evidence", "/developer", "/replay", "/benchmarks"];

const json = (route: Route, body: unknown, status = 200) =>
  route.fulfill({ status, contentType: "application/json", body: JSON.stringify(body) });

/** Answer one API path with a fixed body. Other methods go to the real server. */
const answer = (page: Page, path: string, body: unknown, status = 200, method = "GET") =>
  page.route(`**${path}`, (route) => route.request().method() === method ? json(route, body, status) : route.fallback());
const fail = (page: Page, path: string, method = "GET", status = 500) =>
  answer(page, path, { error: "Simulated failure." }, status, method);
/**
 * Keep one API call open, to show the loading state. A held write is dropped on release,
 * so that it does not change the data for the next state.
 */
async function hold(page: Page, path: string, method = "GET") {
  let release!: () => void;
  const held = new Promise<void>((resolve) => { release = resolve; });
  await page.route(`**${path}`, async (route) => {
    if (route.request().method() !== method) return route.fallback();
    await held;
    await (method === "GET" ? route.fallback() : route.abort()).catch(() => {});
  });
  return release;
}

async function walk(stack: Stack, label: string, states: State[], signedIn: boolean): Promise<string[]> {
  const problems: string[] = [];
  for (const viewport of VIEWPORTS) {
    const context = await browser.newContext({ viewport, reducedMotion: "reduce" });
    const page = await context.newPage();
    page.setDefaultTimeout(15_000);
    page.on("pageerror", (error) => problems.push(`${label} @${viewport.width}: page error ${error.message}`));
    if (signedIn) {
      await page.goto(`${stack.origin}/owner`, { waitUntil: "networkidle" });
      await page.getByLabel("Owner key").fill(stack.accessToken);
      await page.locator("button[type=submit]").click();
      await page.waitForURL("**/evidence");
    }
    for (const state of states) {
      if (state.only && state.only !== viewport.width) continue;
      let release: unknown;
      try {
        release = await state.run(page);
        problems.push(...await check(page, `${label} ${state.name}`));
      } catch (error) {
        problems.push(`${label} ${state.name} @${viewport.width}: could not reach the state: ${(error as Error).message.split("\n").slice(0, 3).join(" ")}`);
      } finally {
        // page.route() resolves to an object, so test the type.
        if (typeof release === "function") await release();
        await page.unrouteAll({ behavior: "ignoreErrors" });
      }
    }
    await context.close();
  }
  return problems;
}

const open = (stack: Stack, page: Page, path: string) => page.goto(`${stack.origin}${path}`, { waitUntil: "networkidle" });
/** Some texts have a hidden copy, for example in a closed menu. */
const see = (page: Page, text: string | RegExp) => page.getByText(text).filter({ visible: true }).first().waitFor();

/** A route state: go to the path, then wait for a text that only this state has. */
const at = (stack: Stack, name: string, path: string, text: string | RegExp, before?: (page: Page) => Promise<unknown>): State => ({
  name,
  run: async (page) => {
    await before?.(page);
    await open(stack, page, path);
    await see(page, text);
  },
});

async function openPalette(page: Page) {
  if (page.viewportSize()!.width > 680) await page.getByRole("button", { name: /open command palette/ }).click();
  else await page.getByRole("button", { name: "More: open all product pages" }).click();
  await page.getByRole("dialog", { name: "Navigate QueueProof" }).waitFor();
}

/** States of the shell that every app screen shares. */
const shellStates = (stack: Stack): State[] => [
  { name: "command palette", run: async (page) => { await open(stack, page, "/queue"); await openPalette(page); } },
  { name: "command palette, no match", run: async (page) => {
    await open(stack, page, "/queue");
    await openPalette(page);
    await page.getByLabel("Search QueueProof pages").fill("zzzz");
  } },
  { name: "account menu", run: async (page) => {
    await open(stack, page, "/queue");
    await page.locator("details.account-menu > summary").filter({ visible: true }).click();
    await page.getByRole("button", { name: "Sign out" }).filter({ visible: true }).waitFor();
  } },
  { name: "more menu", only: 1280, run: async (page) => {
    await open(stack, page, "/queue");
    await page.locator("details.utility-menu > summary").click();
    await see(page, "How it works");
  } },
];

async function ask(stack: Stack, page: Page, question: string) {
  await open(stack, page, "/");
  await page.getByLabel("Cross-source proof question").fill(question);
  await page.getByRole("button", { name: "Ask QueueProof", exact: true }).click();
}
const QUESTION = "Who will ship the AUTH-41 fix?";

describe("every screen state, at desktop and 320 px", () => {
  beforeAll(async () => { browser = await chromium.launch({ channel: "chrome" }); });
  afterAll(async () => {
    console.log(summary("states"));
    await browser?.close();
  });

  it("first run: no HydraDB key, then sources with no queue", async () => {
    const stack = await startStack({ port: 3122, fakePort: 3194 });
    try {
      await stack.signIn();
      await stack.ok("/api/workspace", { method: "POST", body: { name: "Simulated team" } });
      const connectAll = (name: string, body: unknown, status: number, text: string | RegExp): State => ({
        name,
        run: async (page) => {
          await answer(page, "/api/workspace/connect-all", body, status, "POST");
          await open(stack, page, "/evidence");
          await page.getByRole("button", { name: "Connect everything" }).click();
          await see(page, text);
        },
      });
      const problems = await walk(stack, "no key", [
        at(stack, "queue", "/queue", "Connect a source to build your day."),
        at(stack, "ask", "/", "0 verified sources"),
        at(stack, "sources", "/evidence", "Connect everything you already have."),
        at(stack, "approvals", "/approvals", "Nothing needs approval."),
        at(stack, "history", "/replay", "No questions here yet."),
        at(stack, "benchmarks", "/benchmarks", "Run the live benchmark"),
        at(stack, "developer", "/developer", "Developer setup for other MCP clients"),
        { name: "sources, connecting", run: async (page) => {
          const release = await hold(page, "/api/workspace/connect-all", "POST");
          await open(stack, page, "/evidence");
          await page.getByRole("button", { name: "Connect everything" }).click();
          await see(page, "Connecting every source");
          return release;
        } },
        connectAll("sources, key needed", { error: "Give a HydraDB API key." }, 428, "HydraDB API key"),
        connectAll("sources, connect failed", { error: "Simulated failure." }, 500, "Simulated failure."),
        connectAll("sources, connect result", {
          workspace: { id: "w", name: "Simulated team", created: false },
          hydradb: { attached: true, source: "workspace_key", fingerprint: "sim-fingerprint", baseUrl: "https://simulated.example" },
          connectors: [
            { id: "c1", hydradbConnectorId: "sim-slack", provider: "slack", name: "slack (simulated)", resourcesConfigured: 2, error: null },
            { id: "c2", hydradbConnectorId: "sim-gmail", provider: "gmail", name: "gmail (simulated)", resourcesConfigured: 0, error: "No readable resource (simulated)." },
          ],
          summary: { syncQueued: 1, resources: 2, failed: 1, elapsedMs: 1200 }, nextStep: "",
        }, 200, "need attention"),
      ], true);

      await stack.connectSources();
      problems.push(...await walk(stack, "no queue yet", [
        at(stack, "queue", "/queue", "Your sources are verified."),
        { name: "daily brief before the first build", run: async (page) => {
          await open(stack, page, "/queue");
          await page.getByRole("button", { name: "Show the brief" }).click();
          await see(page, "No queue has been built yet.");
        } },
        { name: "queue while it builds", run: async (page) => {
          const release = await hold(page, "/api/queue", "POST");
          await open(stack, page, "/queue");
          await page.getByRole("button", { name: "Build my day" }).click();
          await page.locator("button:disabled").filter({ hasText: /Build/ }).waitFor();
          return release;
        } },
      ], true));
      expect(problems).toEqual([]);
    } finally {
      await stack.stop();
    }
  }, 240_000);

  it("workspace with simulated data", async () => {
    const stack = await startStack({ port: 3122, fakePort: 3194 });
    try {
      await stack.signIn();
      await stack.connectSources();
      for (const index of [0, 1, 2, 3]) await stack.buildQueue(index);
      stack.backdateBuilds();
      await stack.connectLinear();
      const { connectors } = await stack.ok("/api/connectors");
      const registration = await stack.ok("/oauth/register", {
        method: "POST", body: { client_name: "Simulated AI client", redirect_uris: ["http://127.0.0.1:9999/callback"] },
      });
      const consent = `/oauth/authorize?${new URLSearchParams({
        response_type: "code", client_id: registration.client_id, redirect_uri: "http://127.0.0.1:9999/callback",
        code_challenge: "A".repeat(43), code_challenge_method: "S256", scope: "queueproof:read queueproof:propose",
      })}`;

      const queue = (name: string, run: State["run"]): State => ({ name: `queue, ${name}`, run });
      const linear = (name: string, status: Record<string, unknown>, text: string, path = "/approvals"): State =>
        at(stack, `approvals, Linear ${name}`, path, text, (page) => answer(page, "/api/integrations/linear", status));
      const composer = async (page: Page) => {
        await open(stack, page, "/approvals");
        await page.getByRole("button", { name: "Prepare a change" }).click();
        await page.getByRole("dialog", { name: "Prepare a Linear issue." }).waitFor();
      };
      const proposalRow = (name: string, button: string, heading: string): State => ({
        name: `approvals, ${name}`,
        run: async (page) => {
          await answer(page, "/api/actions", { proposals: PROPOSALS });
          await open(stack, page, "/approvals");
          await page.locator("article.approval-row").filter({ hasText: button }).getByRole("button").click();
          await page.getByRole("dialog", { name: heading }).waitFor();
        },
      });
      const sources = (name: string, run: State["run"]): State => ({ name: `sources, ${name}`, run });
      const withConnectors = async (page: Page) => {
        await answer(page, "/api/connectors", { connectors: CONNECTORS });
        await open(stack, page, "/evidence");
        await see(page, "slack data_verified (simulated)");
      };
      const importDialog = (name: string, text: string | RegExp, before: (page: Page) => Promise<unknown>): State =>
        sources(name, async (page) => {
          const release = await before(page);
          await open(stack, page, "/evidence");
          await page.getByRole("button", { name: "Import existing" }).click();
          await see(page, text);
          return release;
        });
      const developer = (name: string, run: (page: Page) => Promise<void>): State => ({
        name: `developer, ${name}`,
        run: async (page) => {
          await open(stack, page, "/developer");
          await page.locator("details.advanced-connect > summary").click();
          await run(page);
        },
      });

      const problems = await walk(stack, "data", [
        ...shellStates(stack),

        queue("task marked done", async (page) => {
          await open(stack, page, "/queue");
          await page.getByRole("button", { name: /^Mark done:/ }).nth(1).click();
          await page.getByRole("button", { name: /^Reopen:/ }).waitFor();
          return async () => {
            await page.getByRole("button", { name: /^Reopen:/ }).click();
            await page.getByRole("button", { name: /^Reopen:/ }).waitFor({ state: "detached" });
          };
        }),
        queue("mark rejected", async (page) => {
          await fail(page, "/api/queue/triage", "PATCH", 409);
          await open(stack, page, "/queue");
          await page.getByRole("button", { name: /^Mark done:/ }).first().click();
          await see(page, "Simulated failure.");
        }),
        queue("chart point and table", async (page) => {
          await open(stack, page, "/queue");
          const chart = page.getByRole("region", { name: "Priority score over queue builds" });
          await chart.getByRole("button", { name: /score \d/ }).first().focus();
          await chart.getByText("All numbers, with source and time").click();
          await chart.getByRole("table").waitFor();
        }),
        at(stack, "queue, history failed", "/queue", "Simulated failure.", (page) => fail(page, "/api/queue/history")),
        queue("refresh running", async (page) => {
          const release = await hold(page, "/api/queue", "POST");
          await open(stack, page, "/queue");
          await page.getByRole("button", { name: "Refresh today" }).click();
          await page.locator("button:disabled").filter({ hasText: "Refresh today" }).waitFor();
          return release;
        }),
        queue("refresh failed", async (page) => {
          await fail(page, "/api/queue", "POST");
          await open(stack, page, "/queue");
          await page.getByRole("button", { name: "Refresh today" }).click();
          await see(page, "Simulated failure.");
        }),

        at(stack, "queue, a source went quiet", "/queue", "returned no records in the last build", (page) =>
          page.route("**/api/queue", async (route) => {
            const response = await route.fetch();
            await route.fulfill({ response, json: { ...await response.json(), quietSources: ["slack"] } });
          })),
        at(stack, "queue, a source did not answer", "/queue", "did not answer in the last build", (page) =>
          page.route("**/api/queue", async (route) => {
            const response = await route.fetch();
            await route.fulfill({ response, json: { ...await response.json(), unansweredSources: ["github"] } });
          })),
        queue("daily brief", async (page) => {
          await open(stack, page, "/queue");
          await page.getByRole("button", { name: "Show the brief" }).click();
          // The heading, not the text: the note above the button also says "do first".
          await page.getByRole("heading", { name: "Do first" }).waitFor();
        }),
        queue("daily brief, writing", async (page) => {
          const release = await hold(page, "/api/queue/brief");
          await open(stack, page, "/queue");
          await page.getByRole("button", { name: "Show the brief" }).click();
          await see(page, "Writing the brief");
          return release;
        }),
        queue("daily brief, failed", async (page) => {
          await fail(page, "/api/queue/brief");
          await open(stack, page, "/queue");
          await page.getByRole("button", { name: "Show the brief" }).click();
          await see(page, "Simulated failure.");
        }),

        { name: "ask, question typed", run: async (page) => {
          await open(stack, page, "/");
          await page.getByLabel("Cross-source proof question").fill(QUESTION);
        } },
        { name: "ask, retrieving", run: async (page) => {
          let release!: () => void;
          stack.fake.state.gate = new Promise<void>((resolve) => { release = resolve; });
          await ask(stack, page, QUESTION);
          await page.getByRole("list", { name: "HydraDB calls" }).getByText("Running").first().waitFor();
          return () => { stack.fake.state.gate = null; release(); };
        } },
        { name: "ask, stopped", run: async (page) => {
          let release!: () => void;
          stack.fake.state.gate = new Promise<void>((resolve) => { release = resolve; });
          await ask(stack, page, QUESTION);
          await page.getByRole("button", { name: "Stop" }).click();
          await see(page, "You stopped waiting");
          return () => { stack.fake.state.gate = null; release(); };
        } },
        { name: "ask, failed", run: async (page) => {
          await fail(page, "/api/ask", "POST");
          await ask(stack, page, QUESTION);
          await see(page, "Simulated failure.");
        } },
        { name: "ask, answer with all details open", run: async (page) => {
          await ask(stack, page, QUESTION);
          await see(page, /claims? cited/);
          for (const summaryElement of await page.locator(".ask-results details > summary").all()) {
            if (await summaryElement.isVisible()) await summaryElement.click();
          }
        } },
        { name: "ask, citation receipt", run: async (page) => {
          await ask(stack, page, QUESTION);
          await page.getByRole("button", { name: /^Open citation 1/ }).first().click();
          await page.getByRole("dialog").waitFor();
        } },
        { name: "ask, second turn", run: async (page) => {
          await ask(stack, page, QUESTION);
          await see(page, /claims? cited/);
          await page.getByRole("button", { name: "Ask a follow-up" }).click();
          await page.getByLabel("Cross-source proof question").fill("Which customer does AUTH-41 block?");
          await page.getByRole("button", { name: "Ask QueueProof", exact: true }).click();
          // The question box and the first turn also hold these words. Only the new result does this.
          await page.locator(".result-question").filter({ hasText: "Which customer does AUTH-41 block?" }).waitFor();
        } },
        { name: "ask, answer withheld", run: async (page) => {
          await ask(stack, page, "What colour is the zeppelin?");
          await see(page, "ANSWER WITHHELD");
        } },

        { name: "history, with questions", run: async (page) => {
          await ask(stack, page, QUESTION);
          await see(page, /claims? cited/);
          await open(stack, page, "/replay");
          await see(page, "Recent questions");
          await see(page, QUESTION);
        } },
        at(stack, "history, recorded runs", "/replay", "Recorded runs", async (page) => {
          await answer(page, "/api/lab", LAB);
          page.once("load", () => void page.locator("details.benchmark-replays > summary").click());
        }),
        { name: "benchmarks, loading", run: async (page) => {
          const release = await hold(page, "/api/lab");
          await page.goto(`${stack.origin}/benchmarks`, { waitUntil: "domcontentloaded" });
          await see(page, "Loading evaluation results");
          return release;
        } },
        at(stack, "benchmarks, failed", "/benchmarks", "Simulated failure.", (page) => fail(page, "/api/lab")),
        { name: "benchmarks, with results", run: async (page) => {
          await answer(page, "/api/lab", LAB);
          await open(stack, page, "/benchmarks");
          await see(page, "Current results");
          for (const summaryElement of await page.locator(".benchmark-screen details > summary").all()) await summaryElement.click();
        } },

        { name: "approvals, new proposal", run: composer },
        { name: "approvals, proposal refused", run: async (page) => {
          await fail(page, "/api/actions", "POST", 422);
          await composer(page);
          await page.getByLabel("What should change?").fill("Simulated change");
          await page.getByLabel("Evidence receipt IDs").fill("simulated-evidence");
          await page.getByLabel("Linear team ID").fill("simulated-team");
          await page.getByRole("button", { name: "Save for review" }).click();
          await see(page, "Simulated failure.");
        } },
        at(stack, "approvals, all proposal states", "/approvals", "Failed proposal (simulated)", (page) => answer(page, "/api/actions", { proposals: PROPOSALS })),
        proposalRow("review a proposal", "Waiting proposal", "Review before commit."),
        proposalRow("execution receipt", "Executed proposal", "Execution receipt."),
        proposalRow("approved, not run", "Approved proposal", "Approval recorded."),
        linear("not configured", { configured: false, status: "not_connected", scope: null, asOf: null }, "Linear OAuth is not configured"),
        linear("not connected", { configured: true, status: "not_connected", scope: null, asOf: null }, "Connect your Linear account."),
        linear("token refused", { configured: true, status: "reauthorize_required", scope: null, asOf: null }, "Connect again."),
        linear("access denied", { configured: true, status: "not_connected", scope: null, asOf: null }, "You did not give access.", "/approvals?linear=denied"),
        linear("connect failed", { configured: true, status: "not_connected", scope: null, asOf: null }, "Linear did not confirm the connection.", "/approvals?linear=failed"),
        at(stack, "approvals, Linear did not load", "/approvals", "Simulated failure.", (page) => fail(page, "/api/integrations/linear")),

        sources("all connector states", withConnectors),
        sources("choose resources", async (page) => {
          await answer(page, "/api/connectors/c2/discover", { resources: [
            { id: "r1", name: "Engineering (simulated)", resourceType: "team", selected: true },
            { id: "r2", name: "Support (simulated)", resourceType: "team", selected: false },
          ] }, 200, "POST");
          await withConnectors(page);
          await page.locator("article.connector-row").filter({ hasText: "linear" }).getByRole("button").click();
          await page.getByRole("dialog").getByText("Engineering (simulated)").waitFor();
        }),
        sources("connection proof", async (page) => {
          await open(stack, page, "/evidence");
          await page.locator("article.connector-row").first().getByRole("button").click();
          await page.getByRole("dialog").getByText("Verified", { exact: true }).waitFor();
        }),
        sources("action failed", async (page) => {
          await fail(page, `/api/connectors/${connectors[0].id}/proof`);
          await open(stack, page, "/evidence");
          await page.locator("article.connector-row").filter({ hasText: connectors[0].name }).getByRole("button").click();
          await see(page, "Simulated failure.");
        }),
        sources("add, loading", async (page) => {
          const release = await hold(page, "/api/providers");
          await open(stack, page, "/evidence");
          await page.getByRole("button", { name: "Add source" }).click();
          await page.getByRole("dialog").getByRole("status").waitFor();
          return release;
        }),
        sources("add", async (page) => {
          await answer(page, "/api/providers", { providers: [{
            id: "slack", name: "Slack (simulated)", available: true, maturity: "beta", category: "chat", supportClass: "contract-compatible",
            authTypes: ["oauth", "api_key"], indexedObjectTypes: ["message"],
            credentialFields: [
              { name: "api_token", title: "API token", required: true, format: "password", description: "A simulated secret field." },
              { name: "region", title: "Region", enum: ["eu", "us"] },
            ],
          }] });
          await open(stack, page, "/evidence");
          await page.getByRole("button", { name: "Add source" }).click();
          await page.getByRole("dialog").getByText("Slack (simulated)").first().waitFor({ state: "attached" });
        }),
        importDialog("import, loading", "Checking this HydraDB account", (page) => hold(page, "/api/hydradb/connectors")),
        importDialog("import, nothing to add", "Everything accessible is already in QueueProof.", async () => {}),
        importDialog("import, list", "2 available", async (page) => {
          await answer(page, "/api/hydradb/connectors", { connectors: ["github", "notion"].map((provider) => ({
            hydradbConnectorId: `sim-new-${provider}`, provider, name: `${provider} with a long account name (simulated)`,
            database: "work", collection: "a-long-collection-name", imported: false, upstreamStatus: "synced",
          })) });
        }),
        importDialog("import, failed", "Simulated failure.", (page) => fail(page, "/api/hydradb/connectors")),
        sources("files in every stage", async (page) => {
          await answer(page, "/api/documents", { documents: DOCUMENTS });
          await answer(page, "/api/documents/d1/status", { document: DOCUMENTS[1], terminal: false });
          await open(stack, page, "/evidence");
          await see(page, "simulated-runbook-with-a-long-name-indexed.pdf");
        }),
        sources("upload failed", async (page) => {
          await fail(page, "/api/documents", "POST");
          await open(stack, page, "/evidence");
          await page.locator(".file-picker input").setInputFiles({ name: "simulated.txt", mimeType: "text/plain", buffer: Buffer.from("simulated") });
          await page.getByRole("button", { name: "Ingest document" }).click();
          await see(page, "Simulated failure.");
        }),
        sources("relationship map", async (page) => {
          await open(stack, page, "/evidence");
          await page.locator("details.relationship-disclosure > summary").click();
          await page.locator(".relationship-panel-body").waitFor();
          await page.locator(".relationship-panel-body [role=status]").waitFor({ state: "detached" });
        }),

        developer("client settings", async (page) => {
          for (const name of ["Claude Code", "Kilo Code", "Generic MCP"]) await page.getByRole("button", { name, exact: true }).click();
        }),
        developer("new key", async (page) => {
          await page.getByRole("button", { name: "Create developer key" }).click();
          await see(page, "Copy this now.");
        }),
        developer("key failed", async (page) => {
          await fail(page, "/api/mcp-tokens", "POST");
          await page.getByRole("button", { name: "Create developer key" }).click();
          await see(page, "Simulated failure.");
        }),
        at(stack, "developer, bad authorize link", "/developer?oauth=invalid_request", "could not accept the request from the AI client"),
        at(stack, "consent for an AI client", consent, "This client will be able to"),
        at(stack, "owner, signed in", "/owner", "Owner controls are available"),

        // Last: this changes the data for the states after it. Each width adds its own record.
        queue("new evidence on a done task", async (page) => {
          await open(stack, page, "/queue");
          await page.getByRole("button", { name: /^Mark done: AUTH-41/ }).click();
          await page.getByRole("button", { name: /^Reopen: AUTH-41/ }).waitFor();
          const id = `SL-${page.viewportSize()!.width}`;
          stack.fake.state.records = [...stack.fake.state.records, {
            ...stack.fake.builds[3]![0]!, id, chunkId: `${id}-chunk-1`, provider: "slack",
            title: "AUTH-41 regression (simulated)", excerpt: `The AUTH-41 token refresh fix regressed and is blocked again today (${id}).`,
          }];
          await stack.ok("/api/queue", { method: "POST" });
          await open(stack, page, "/queue");
          await see(page, "New evidence since you marked this done");
        }),
      ], true);
      expect(problems).toEqual([]);
    } finally {
      await stack.stop();
    }
  }, 600_000);

  it("signed out", async () => {
    const stack = await startStack({ port: 3122, fakePort: 3194 });
    try {
      const ownerKey = async (page: Page, key: string) => {
        await open(stack, page, "/owner");
        await page.getByLabel("Owner key").fill(key);
        await page.locator("button[type=submit]").click();
      };
      const problems = await walk(stack, "signed out", [
        { name: "owner, checking the session", run: async (page) => {
          const release = await hold(page, "/api/session");
          await page.goto(`${stack.origin}/owner`, { waitUntil: "domcontentloaded" });
          await see(page, "Checking session");
          return release;
        } },
        at(stack, "owner, session check failed", "/owner", "temporarily unavailable", (page) => fail(page, "/api/session")),
        { name: "owner, checking the key", run: async (page) => {
          const release = await hold(page, "/api/session", "POST");
          await ownerKey(page, "not-the-owner-key-0000000000");
          await see(page, "Verifying");
          return release;
        } },
        { name: "app sign-in, wrong key", run: async (page) => {
          await open(stack, page, "/queue");
          await page.getByLabel("Access token").fill("not-the-owner-key-0000000000");
          await page.getByRole("button", { name: "Open owner workspace" }).click();
          await see(page, "Invalid access token.");
        } },
      ], false);
      expect(problems).toEqual([]);
    } finally {
      await stack.stop();
    }
  }, 120_000);

  it("deployments with a part missing", async () => {
    const variants: Array<{ label: string; extraEnv: Record<string, string>; states: (stack: Stack) => State[] }> = [
      { label: "no storage", extraEnv: { QUEUEPROOF_SQLITE_PATH: "" }, states: (stack) => [
        at(stack, "app", "/", /storage/i),
      ] },
      { label: "storage does not open", extraEnv: { QUEUEPROOF_SQLITE_PATH: "/" }, states: (stack) => [
        at(stack, "app", "/", /storage|could not start/i),
      ] },
      { label: "no sign-in method", extraEnv: { QUEUEPROOF_ACCESS_TOKEN: "" }, states: (stack) => [
        at(stack, "app", "/", "Sign-in is not configured."),
        at(stack, "owner", "/owner", "Owner sign-in is not configured"),
      ] },
      { label: "accounts configured", extraEnv: {
        QUEUEPROOF_AUTH_MODE: "supabase", QUEUEPROOF_LEGACY_OWNER_SIGNIN: "false",
        NEXT_PUBLIC_SUPABASE_URL: "https://simulated.supabase.co", NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY: "simulated-publishable-key-not-real",
      }, states: (stack) => [
        at(stack, "app sign-in", "/queue", "Your private evidence workspace."),
        at(stack, "sign in", "/sign-in", "Sign in to QueueProof."),
        at(stack, "create account", "/sign-in?mode=signup", "Start your QueueProof."),
        at(stack, "sign-in link expired", "/sign-in?error=otp_expired", "Sign in to QueueProof."),
        { name: "sign in, service does not answer", run: async (page) => {
          await page.route("https://simulated.supabase.co/**", (route) => route.abort());
          await open(stack, page, "/sign-in");
          await page.getByLabel("Work email").fill("person@example.com");
          await page.getByRole("button", { name: "Email me a sign-in link" }).click();
          await see(page, "Your email address is not the cause.");
        } },
      ] },
    ];
    const problems: string[] = [];
    for (const variant of variants) {
      const stack = await startStack({ port: 3122, fakePort: 3194, extraEnv: variant.extraEnv });
      try {
        problems.push(...await walk(stack, variant.label, variant.states(stack), false));
      } finally {
        await stack.stop();
      }
    }
    expect(problems).toEqual([]);
  }, 240_000);

  it("with the answer check turned on", async () => {
    const stack = await startStack({ port: 3122, fakePort: 3194, extraEnv: {
      QUEUEPROOF_JUDGE_URL: "https://simulated.model.example/v1",
      QUEUEPROOF_JUDGE_MODEL: "simulated",
      QUEUEPROOF_JUDGE_API_KEY: "not-a-real-key",
    } });
    try {
      await stack.signIn();
      await stack.connectSources();
      const problems = await walk(stack, "answer check", [
        { name: "answer withheld", run: async (page) => {
          await ask(stack, page, "What salary does Priya get for the AUTH-41 fix?");
          await see(page, "do not state what was asked");
        } },
        { name: "check did not run", run: async (page) => {
          await ask(stack, page, "Who will ship the AUTH-41 zebra fix?");
          await see(page, "The answer check did not run.");
        } },
      ], true);
      expect(problems).toEqual([]);
    } finally {
      await stack.stop();
    }
  }, 180_000);

  it("public read-only sandbox", async () => {
    const owner = await startStack({ port: 3122, fakePort: 3194 });
    let workspaceId: string;
    try {
      await owner.signIn();
      await owner.connectSources();
      for (const index of [0, 1, 2, 3]) await owner.buildQueue(index);
      workspaceId = (await owner.ok("/api/workspace")).view.workspace.id;
    } finally {
      await owner.stop();
    }
    const extraEnv = {
      QUEUEPROOF_PUBLIC_ACCESS: "true",
      QUEUEPROOF_PUBLIC_WORKSPACE_ID: workspaceId,
      QUEUEPROOF_ENCRYPTION_KEY: owner.env.QUEUEPROOF_ENCRYPTION_KEY,
    };
    const stack = await startStack({ port: 3122, fakePort: 3194, keepData: true, extraEnv });
    try {
      const problems = await walk(stack, "public, not provisioned", [at(stack, "app", "/", /not (yet )?available|unavailable/i)], false);
      // The real command that an operator runs.
      const provision = spawnSync(process.execPath,
        ["--experimental-transform-types", "scripts/provision-public-workspace.mjs", "--workspace", workspaceId],
        { env: { ...process.env, QUEUEPROOF_SQLITE_PATH: owner.databasePath, TURSO_DATABASE_URL: "" }, encoding: "utf8" });
      expect(provision.status, provision.stderr).toBe(0);
      problems.push(...await walk(stack, "public", [
        // The app shell and a heading: any text would also match an error page.
        ...APP_ROUTES.map((route): State => ({ name: route, run: async (page) => {
          await open(stack, page, route);
          await page.locator(".qp-app main :is(h1, h2)").first().waitFor();
        } })),
        { name: "task open", run: async (page) => {
          await open(stack, page, "/queue");
          await page.locator("button.hero-packet").click();
          await page.getByRole("dialog").waitFor();
        } },
        { name: "answer", run: async (page) => {
          await ask(stack, page, QUESTION);
          await see(page, /claims? cited|ANSWER WITHHELD/);
        } },
        { name: "developer setup", run: async (page) => {
          await open(stack, page, "/developer");
          await page.locator("details.advanced-connect > summary").click();
          await see(page, "No account or key required");
        } },
      ], false));
      expect(problems).toEqual([]);
    } finally {
      await stack.stop();
    }
  }, 240_000);
});
