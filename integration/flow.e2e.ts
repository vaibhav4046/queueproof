/**
 * One end-to-end test of the whole flow in a real browser, with an axe check on each
 * screen. Needs `pnpm build` and Google Chrome. Providers and data are SIMULATED.
 * Set QP_SCREENSHOTS=1 to keep pictures of the run in .data/screens.
 */
import AxeBuilder from "@axe-core/playwright";
import { chromium, type Browser, type Page } from "playwright-core";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { startStack } from "./stack.mjs";

type Stack = Awaited<ReturnType<typeof startStack>>;
let stack: Stack;
let browser: Browser;
let page: Page;
const pageErrors: string[] = [];

async function expectAccessible(screen: string) {
  const { violations } = await new AxeBuilder({ page })
    .withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"])
    .analyze();
  const report = violations.map((violation) =>
    `${violation.id} (${violation.impact}): ${violation.nodes.slice(0, 4).map((node) => `${node.target.join(" ")} ${node.any[0]?.message ?? ""}`).join(" | ")}`);
  console.log(`AXE ${screen}: ${violations.length} violations`);
  expect(report, screen).toEqual([]);
}

const screenshot = async (name: string) => {
  if (process.env.QP_SCREENSHOTS) await page.screenshot({ path: `.data/screens/${name}.png`, animations: "disabled" });
};

describe("the whole flow in a browser", () => {
  beforeAll(async () => {
    stack = await startStack({ port: 3120, fakePort: 3192 });
    await stack.signIn();
    await stack.connectSources();
    for (const index of [0, 1, 2, 3]) await stack.buildQueue(index);
    stack.backdateBuilds();

    browser = await chromium.launch({ channel: "chrome" });
    const context = await browser.newContext({ viewport: { width: 1280, height: 900 }, reducedMotion: "reduce" });
    // Real Linear shows its consent page here. The fake gives a marked stand-in.
    await context.route("https://linear.app/oauth/authorize**", async (route) => {
      const response = await stack.fake.fetch(route.request().url().replace("linear.app", "api.linear.app"));
      await route.fulfill({ status: response.status, contentType: "text/html", body: await response.text() });
    });
    // Playwright does not route the target of a redirect. So turn the app's redirect
    // to Linear into a new navigation, with the same URL.
    await context.route("**/api/integrations/linear/start", async (route) => {
      const response = await route.fetch({ maxRedirects: 0 });
      const location = response.headers().location!;
      await route.fulfill({ status: 200, contentType: "text/html", body: `<script>location.replace(${JSON.stringify(location)})</script>` });
    });
    page = await context.newPage();
    page.on("pageerror", (error) => pageErrors.push(error.message));
    page.setDefaultTimeout(20_000);
  });

  afterAll(async () => {
    await browser?.close();
    await stack?.stop();
  });

  it("signs the owner in", async () => {
    await page.goto(`${stack.origin}/owner`, { waitUntil: "networkidle" });
    await page.getByLabel("Owner key").fill(stack.accessToken);
    await page.locator("button[type=submit]").click();
    await page.waitForURL("**/evidence");
  });

  it("shows the score history with a source and an as-of time for each number", async () => {
    await page.goto(`${stack.origin}/queue`, { waitUntil: "networkidle" });
    const chart = page.getByRole("region", { name: "Priority score over queue builds" });
    await chart.waitFor();
    expect(await chart.getByText("Simulated data").isVisible()).toBe(true);
    await chart.getByRole("button", { name: /score \d/ }).first().focus();
    await expect.poll(() => chart.innerText()).toMatch(/As of .+ UTC · source (slack|linear|github): .+\(simulated\)/);
    await chart.getByText("All numbers, with source and time").click();
    const rows = chart.locator("tbody tr");
    expect(await rows.count()).toBeGreaterThanOrEqual(8);
    for (const row of await rows.all()) {
      const cells = await row.locator("td").allInnerTexts();
      expect(cells[2]).toMatch(/\d{4}/);
      expect(cells[3]).toMatch(/(slack|linear|github): /);
    }
    await chart.scrollIntoViewIfNeeded();
    await screenshot("queue-history");
    await expectAccessible("queue with history");
  });

  it("shows a done mark at once, and rolls it back when the server rejects it", async () => {
    const items = (await stack.ok("/api/queue")).items as Array<{ packetId: string; title: string }>;
    const task = items.find((entry) => entry.title.includes("Billing export"))!;
    // Another session marks the task and opens it again. The page does not know.
    await stack.ok("/api/queue/triage", { method: "PATCH", body: { packetId: task.packetId, state: "done", expectedVersion: 0 } });
    await stack.ok("/api/queue/triage", { method: "PATCH", body: { packetId: task.packetId, state: "open", expectedVersion: 1 } });

    let release!: () => void;
    const held = new Promise<void>((resolve) => { release = resolve; });
    await page.route("**/api/queue/triage", async (route) => { await held; await route.continue(); });

    await page.getByRole("button", { name: `Mark done: ${task.title}` }).click();
    // The server has not seen the request yet.
    await page.getByRole("button", { name: `Reopen: ${task.title}` }).waitFor();
    release();
    await page.getByText("This task changed after you loaded it").waitFor();
    await page.getByRole("button", { name: `Mark done: ${task.title}` }).waitFor();
    await screenshot("optimistic-rollback");
    await expectAccessible("queue after a rollback");
    await page.unroute("**/api/queue/triage");

    // The rollback took the server's version, so the next attempt is accepted.
    await page.getByRole("button", { name: `Mark done: ${task.title}` }).click();
    await page.getByRole("button", { name: `Reopen: ${task.title}` }).waitFor();
    await expect.poll(async () => {
      const current = (await stack.ok("/api/queue")).items as Array<{ title: string; triage: { state: string; version: number } }>;
      return current.find((entry) => entry.title === task.title)!.triage;
    }).toMatchObject({ state: "done", version: 3 });
  });

  it("shows each HydraDB call while the answer is built", async () => {
    let release!: () => void;
    stack.fake.state.gate = new Promise<void>((resolve) => { release = resolve; });
    await page.goto(`${stack.origin}/`, { waitUntil: "networkidle" });
    await page.getByLabel("Cross-source proof question").fill("Who will ship the AUTH-41 fix?");
    await page.getByRole("button", { name: "Quick: Quick checks direct facts" }).click();
    await page.getByRole("button", { name: "Ask QueueProof", exact: true }).click();
    const calls = page.getByRole("list", { name: "HydraDB calls" });
    await calls.getByText("Running").first().waitFor();
    await calls.scrollIntoViewIfNeeded();
    await screenshot("tool-status");
    await expectAccessible("ask while retrieving");
    release();
    stack.fake.state.gate = null;
    await page.getByText(/claims? cited/).first().waitFor();
    await expectAccessible("ask with an answer");
  });

  it("connects Linear, then creates an approved issue from a task", async () => {
    await page.goto(`${stack.origin}/approvals`, { waitUntil: "networkidle" });
    await expectAccessible("approvals before connection");
    await page.getByRole("link", { name: "Connect Linear" }).click();
    await page.getByRole("link", { name: "Allow" }).click();
    await page.waitForURL("**/approvals?linear=connected");
    await page.getByText("Linear is connected.").waitFor();
    await screenshot("linear-connected");
    await expectAccessible("approvals with Linear connected");

    await page.goto(`${stack.origin}/queue`, { waitUntil: "networkidle" });
    await page.locator("button.hero-packet").click();
    await page.getByRole("button", { name: "Send for review" }).click();
    await page.getByLabel("Linear team ID").fill("simulated-team");
    await page.getByRole("button", { name: "Save for review" }).click();
    await page.getByRole("button", { name: "Review", exact: true }).click();
    await page.getByRole("checkbox").check();
    await page.getByRole("button", { name: "Approve and execute once" }).click();
    await page.getByText("Linear confirmed issue creation.").waitFor();
    expect(stack.fake.state.issues).toHaveLength(1);
    await expectAccessible("approvals after execution");
  });

  it("has no uncaught page errors", () => {
    expect(pageErrors).toEqual([]);
  });
});
