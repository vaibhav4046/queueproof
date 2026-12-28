// Pictures of the real app for the README:  pnpm build && pnpm screenshots
// It starts the app with a new, empty workspace. Nothing is seeded and no provider is called,
// so each picture shows what a new owner sees.
import { spawn } from "node:child_process";
import { randomBytes } from "node:crypto";
import { mkdirSync, rmSync } from "node:fs";
import { chromium } from "playwright-core";

const port = Number(process.env.PORT ?? 3170);
const origin = `http://localhost:${port}`;
const ownerKey = randomBytes(24).toString("base64url");
const database = ".data/screenshots.db";
if (await fetch(origin).then(() => true, () => false)) throw new Error(`Port ${port} is already in use.`);
mkdirSync(".data", { recursive: true });
rmSync(database, { force: true });

const server = spawn(process.execPath, ["node_modules/next/dist/bin/next", "start", "-p", String(port)], {
  stdio: "ignore",
  env: {
    ...process.env,
    NODE_ENV: "production",
    QUEUEPROOF_ENCRYPTION_KEY: randomBytes(32).toString("base64"),
    QUEUEPROOF_ACCESS_TOKEN: ownerKey,
    QUEUEPROOF_AUTH_MODE: "legacy",
    QUEUEPROOF_LEGACY_OWNER_SIGNIN: "true",
    QUEUEPROOF_PUBLIC_ACCESS: "false",
    TURSO_DATABASE_URL: "",
    TURSO_AUTH_TOKEN: "",
    QUEUEPROOF_SQLITE_PATH: database,
  },
});

let browser;
try {
  // PLAYWRIGHT_CHROMIUM points at an installed browser where Playwright has none.
  browser = await chromium.launch(process.env.PLAYWRIGHT_CHROMIUM
    ? { executablePath: process.env.PLAYWRIGHT_CHROMIUM }
    : { channel: "chrome" });
  for (let attempt = 0; ; attempt += 1) {
    if (await fetch(`${origin}/owner`).then((r) => r.ok, () => false)) break;
    if (attempt === 120 || server.exitCode !== null) throw new Error("The app did not start. Run pnpm build first.");
    await new Promise((done) => setTimeout(done, 500));
  }
  mkdirSync("docs/assets", { recursive: true });
  for (const [suffix, viewport] of [["", { width: 1280, height: 800 }], ["-phone", { width: 320, height: 700 }]]) {
    const page = await browser.newPage({ viewport, deviceScaleFactor: 2, reducedMotion: "reduce" });
    await page.goto(`${origin}/owner`, { waitUntil: "networkidle" });
    await page.getByLabel("Owner key").fill(ownerKey);
    await page.getByLabel("Owner key").press("Enter");
    await page.waitForURL((url) => !url.pathname.startsWith("/owner"));
    await page.goto(`${origin}/queue`, { waitUntil: "networkidle" });
    // The first visit of a new owner asks for a workspace name.
    const create = page.getByRole("button", { name: "Create workspace" });
    if (await create.isVisible()) {
      await create.click();
      await create.waitFor({ state: "hidden" });
    }
    for (const [name, path] of [["today", "/queue"], ["sources", "/evidence"], ["ask", "/"]]) {
      await page.goto(`${origin}${path}`, { waitUntil: "networkidle" });
      await page.screenshot({ path: `docs/assets/${name}${suffix}.png` });
    }
    await page.close();
  }
  console.log("Wrote docs/assets/{today,sources,ask}{,-phone}.png");
} finally {
  await browser?.close();
  server.kill();
}
