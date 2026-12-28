/**
 * Every web route and state, at desktop and at 320 px: an axe check and a reflow check
 * (no sideways scroll, WCAG 1.4.10). Providers and data are SIMULATED.
 * Set QP_SWEEP_SHOTS=<folder> to also write a screenshot of each screen.
 */
import AxeBuilder from "@axe-core/playwright";
import { chromium, type Browser, type Page } from "playwright-core";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { startStack } from "./stack.mjs";

type Stack = Awaited<ReturnType<typeof startStack>>;
let stack: Stack;
let browser: Browser;

const VIEWPORTS = [{ width: 1280, height: 900 }, { width: 320, height: 700 }];
const APP_ROUTES = ["/", "/demo", "/queue", "/approvals", "/evidence", "/developer", "/replay", "/benchmarks"];
const PUBLIC_ROUTES = ["/method", "/privacy", "/terms", "/support", "/owner", "/sign-in", "/sign-in?error=access_denied",
  "/oauth/authorize", "/no-such-page"];

async function check(page: Page, screen: string): Promise<string[]> {
  const width = page.viewportSize()!.width;
  const name = `${screen} @${width}`;
  if (process.env.QP_SWEEP_SHOTS) {
    const file = name.replace(/[^\w@-]+/g, "_");
    await page.screenshot({ path: `${process.env.QP_SWEEP_SHOTS}/${file}.png`, fullPage: true, animations: "disabled", timeout: 90_000 });
  }
  const { violations } = await new AxeBuilder({ page })
    .withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa", "best-practice"])
    .analyze();
  const problems = violations.map((violation) => `${name}: ${violation.id} (${violation.impact}) ${violation.nodes.length}x `
    + violation.nodes.slice(0, 3).map((node) => `[${node.target.join(" ")}] ${(node.any[0] ?? node.none[0] ?? node.all[0])?.message ?? ""}`).join(" | "));
  const overflow = await page.evaluate(() => {
    const limit = document.documentElement.clientWidth;
    if (document.documentElement.scrollWidth <= limit + 1) {
      // A hidden overflow on the root can still cut content off.
      const cut = [...document.querySelectorAll("body a, body button, body input, body h1, body h2, body p")]
        .filter((element) => {
          const box = element.getBoundingClientRect();
          if (!box.width || box.right <= limit + 1) return false;
          for (let parent = element.parentElement; parent && parent !== document.body; parent = parent.parentElement)
            if (/(auto|scroll)/.test(getComputedStyle(parent).overflowX)) return false;
          return getComputedStyle(element).visibility !== "hidden";
        });
      return cut.slice(0, 3).map((element) => `${element.tagName}.${element.className} "${element.textContent?.slice(0, 30)}"`);
    }
    return [`page is ${document.documentElement.scrollWidth}px wide`];
  });
  if (overflow.length) problems.push(`${name}: reflow ${overflow.join(" | ")}`);
  // Text under 11 px is not readable. WCAG sets no minimum, so axe does not report it.
  const tiny = await page.evaluate(() => {
    const found: string[] = [];
    for (const element of document.querySelectorAll<HTMLElement>("body *")) {
      if (![...element.childNodes].some((node) => node.nodeType === 3 && node.textContent!.trim())) continue;
      const style = getComputedStyle(element);
      if (!element.getClientRects().length || style.visibility === "hidden") continue;
      // A size of 0 hides a text label behind an icon. The accessible name stays.
      if (parseFloat(style.fontSize) > 0 && parseFloat(style.fontSize) < 11) found.push(`${element.tagName}.${element.getAttribute("class") ?? ""} ${style.fontSize} "${element.textContent!.trim().slice(0, 20)}"`);
    }
    return found;
  });
  if (tiny.length) problems.push(`${name}: tiny-text ${tiny.length}x ${tiny.slice(0, 3).join(" | ")}`);
  return problems;
}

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
    await browser?.close();
    await stack?.stop();
  });

  it("signed out", async () => {
    const problems = await sweep([...APP_ROUTES, ...PUBLIC_ROUTES], "signed out", false, async (page) => {
      await visit(page, "/owner");
      await page.getByLabel("Owner key").fill("not-the-owner-key-0000000000");
      await page.locator("button[type=submit]").click();
      await page.getByRole("alert").first().waitFor();
      return check(page, "signed out /owner wrong key");
    });
    expect(problems).toEqual([]);
  });

  it("signed in, empty workspace", async () => {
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
