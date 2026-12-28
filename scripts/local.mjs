// Run QueueProof on this computer with your own accounts:  pnpm local
// The first run makes two keys in .data/local.env (git ignores it) and builds the app.
// After you change or update the code, run `pnpm build` first.
import { spawn, spawnSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { parseEnv } from "node:util";

const port = Number(process.env.PORT ?? 3000);
const next = "node_modules/next/dist/bin/next";
const keyFile = ".data/local.env";

mkdirSync(".data", { recursive: true });
if (!existsSync(keyFile)) {
  // The encryption key protects the HydraDB key that you save in the app. Keep this file.
  writeFileSync(keyFile, [
    `QUEUEPROOF_ENCRYPTION_KEY=${randomBytes(32).toString("base64")}`,
    `QUEUEPROOF_ACCESS_TOKEN=${randomBytes(24).toString("base64url")}`,
    "",
  ].join("\n"), { mode: 0o600 });
}
const keys = parseEnv(readFileSync(keyFile, "utf8"));

if (!existsSync(".next/BUILD_ID")) {
  const build = spawnSync(process.execPath, [next, "build", "--webpack"], { stdio: "inherit" });
  if (build.status !== 0) process.exit(build.status ?? 1);
}

console.log(`
QueueProof, on this computer only.

  Open       http://localhost:${port}/owner
  Owner key  ${keys.QUEUEPROOF_ACCESS_TOKEN}   (saved in ${keyFile})

Then open Sources and add your HydraDB key. Press Ctrl+C to stop.
`);

const server = spawn(process.execPath, [next, "start", "-H", "localhost", "-p", String(port)], {
  stdio: "inherit",
  env: {
    ...process.env,
    ...keys,
    NODE_ENV: "production",
    QUEUEPROOF_AUTH_MODE: "legacy",
    QUEUEPROOF_LEGACY_OWNER_SIGNIN: "true",
    QUEUEPROOF_PUBLIC_ACCESS: "false",
    TURSO_DATABASE_URL: "",
    TURSO_AUTH_TOKEN: "",
    QUEUEPROOF_SQLITE_PATH: ".data/queueproof.db",
  },
});
for (const signal of ["SIGINT", "SIGTERM"]) process.on(signal, () => server.kill(signal));
server.on("exit", (code) => process.exit(code ?? 0));
