/**
 * Every web route, at desktop and at 320 px. The states of each screen are in
 * states.e2e.ts. Providers and data are SIMULATED.
 * Set QP_SWEEP_SHOTS=<folder> to also write a screenshot of each screen.
 */
import { chromium, type Browser, type Page } from "playwright-core";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { check, summary, VIEWPORTS } from "./check";
import { startStack } from "./stack.mjs";

type Stack = Awaited<ReturnType<typeof startStack>>;
let stack: Stack;
let browser: Browser;

const APP_ROUTES = ["/", "/demo", "/queue", "/approvals", "/evidence", "/developer", "/replay", "/benchmarks"];
const PUBLIC_ROUTES = ["/method", "/privacy", "/terms", "/support", "/owner", "/sign-in", "/sign-in?error=access_denied",
  "/oauth/authorize", "/no-such-page"];

async function visit(page: Page, path: string) {
  await page.goto(`${stack.origin}${path}`, { waitUntil: "networkidle" });
  await page.locator("h1, h2").first().waitFor({ state: "attached" });
}

async function sweep(routes: string[], state: string, signedIn: boolean, extra?: (page: Page) => Promise<string[]>) {
  const problems: string[] = [];
  for (const viewport of VIEWPORTS) {
    const context = await browser.newContext({ viewport, reducedMotion: "reduce" });
    const page = await context.newPage();
    page.setDefaultTimeout(20_000);
    page.on("pageerror", (error) => problems.push(`${state} @${viewport.width}: page error ${error.message}`));
    if (signedIn) {
      await visit(page, "/owner");
      await page.getByLabel("Owner key").fill(stack.accessToken);
      await page.locator("button[type=submit]").click();
      await page.waitForURL("**/evidence");
    }
    for (const route of routes) {
      await visit(page, route);
      problems.push(...await check(page, `${state} ${route}`));
    }
    if (extra) problems.push(...await extra(page));
    await context.close();
  }
  return problems;
}

describe("every screen and state, at desktop and 320 px", () => {
  beforeAll(async () => {
    stack = await startStack({ port: 3121, fakePort: 3193 });
    browser = await chromium.launch({ channel: "chrome" });
  });

  afterAll(async () => {
    console.log(summary("routes"));
    await browser?.close();
    await stack?.stop();
  });

  it("signed out", async () => {
    const problems = await sweep([...APP_ROUTES, ...PUBLIC_ROUTES], "signed out", false, async (page) => {
      await visit(page, "/owner");
      await page.getByLabel("Owner key").fill("not-the-owner-key-0000000000");
      await page.locator("button[type=submit]").click();
      // Next.js has its own hidden role="alert". Wait for the message itself.
      await page.getByText("Invalid access token.").waitFor();
      return check(page, "signed out /owner wrong key");
    });
    expect(problems).toEqual([]);
  });

  it("signed in, before a workspace exists", async () => {
    await stack.signIn();
    expect(await sweep(APP_ROUTES, "empty", true)).toEqual([]);
  });

  it("signed in, with simulated data", async () => {
    await stack.connectSources();
    for (const index of [0, 1, 2, 3]) await stack.buildQueue(index);
    stack.backdateBuilds();
    await stack.connectLinear();
    const problems = await sweep(APP_ROUTES, "data", true, async (page) => {
      const found: string[] = [];
      await visit(page, "/queue");
      await page.locator("button.hero-packet").click();
      // Keyboard users start inside the dialog, not on the page behind it.
      await expect.poll(() => page.evaluate(() => Boolean(document.activeElement?.closest("[role=dialog]")))).toBe(true);
      found.push(...await check(page, "data /queue task open"));
      await page.getByRole("button", { name: "Send for review" }).click();
      // The click moves to another page. Its title is empty for a moment while it arrives.
      await page.waitForURL("**/approvals");
      await expect.poll(() => page.title()).toBe("Review changes · QueueProof");
      found.push(...await check(page, "data /queue review form"));
      await visit(page, "/");
      await page.getByLabel("Cross-source proof question").fill("Who will ship the AUTH-41 fix?");
      await page.getByRole("button", { name: "Ask QueueProof", exact: true }).click();
      await page.getByText(/claims? cited/).first().waitFor();
      found.push(...await check(page, "data / answer"));
      return found;
    });
    expect(problems).toEqual([]);
  });
});
