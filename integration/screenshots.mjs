// Take the README pictures from the built app with SIMULATED data:  pnpm screenshots
// Needs `pnpm build` and Google Chrome.
import { chromium } from "playwright-core";
import { startStack } from "./stack.mjs";

const stack = await startStack({ port: 3124, fakePort: 3197 });
await stack.signIn();
await stack.connectSources();
for (const index of [0, 1, 2, 3]) await stack.buildQueue(index);
stack.backdateBuilds();
await stack.connectLinear();
const browser = await chromium.launch({ channel: "chrome" });

async function session(viewport) {
  const context = await browser.newContext({ viewport, deviceScaleFactor: 2, reducedMotion: "reduce" });
  const page = await context.newPage();
  await page.goto(`${stack.origin}/owner`);
  await page.getByLabel("Owner key").fill(stack.accessToken);
  await page.locator("button[type=submit]").click();
  await page.waitForURL("**/evidence");
  return page;
}
const go = (page, path) => page.goto(`${stack.origin}${path}`, { waitUntil: "networkidle" });
const file = (name) => ({ path: `docs/assets/${name}.png`, animations: "disabled" });

try {
  const desktop = await session({ width: 1280, height: 860 });
  await go(desktop, "/queue");
  await desktop.screenshot(file("today"));
  const chart = desktop.getByRole("region", { name: "Priority score over queue builds" });
  await chart.getByRole("button", { name: /score \d/ }).first().focus();
  await chart.screenshot(file("queue-history"));
  await desktop.getByRole("button", { name: "Show the brief" }).click();
  await desktop.getByRole("heading", { name: "Do first" }).waitFor();
  // The report is long. Take its first part.
  const box = await desktop.locator("#daily-brief-title").evaluate((heading) => {
    const panel = heading.closest("section").getBoundingClientRect();
    return { x: panel.x, y: panel.y + window.scrollY, width: panel.width, height: Math.min(panel.height, 900) };
  });
  await desktop.screenshot({ ...file("daily-brief"), fullPage: true, clip: box });

  await go(desktop, "/");
  await desktop.getByLabel("Cross-source proof question").fill("Who will ship the AUTH-41 fix?");
  await desktop.getByRole("button", { name: "Ask QueueProof", exact: true }).click();
  await desktop.getByText(/claims? cited/).first().waitFor();
  await desktop.locator(".answer-surface").screenshot(file("answer"));

  const phone = await session({ width: 390, height: 780 });
  await go(phone, "/queue");
  await phone.screenshot(file("phone"));
  console.log("Wrote docs/assets/{today,queue-history,daily-brief,answer,phone}.png");
} finally {
  await browser.close();
  await stack.stop();
}
