import { afterEach, describe, expect, it, vi } from "vitest";
import { encryptSecret } from "../lib/server/crypto";
import { linearAccessToken } from "../lib/server/linear-oauth";
import { requireDb } from "../lib/server/runtime";
import { ensureCoreSchema } from "../lib/server/store";

afterEach(() => vi.unstubAllEnvs());

describe("Linear OAuth kill switch", () => {
  it("uses a stored token only while the OAuth settings exist", async () => {
    vi.stubEnv("QUEUEPROOF_ENCRYPTION_KEY", "kill-switch-test-key-material-32-characters");
    await ensureCoreSchema();
    await requireDb().prepare(
      `INSERT INTO linear_connections (workspace_id, encrypted_access_token, expires_at, scope, connected_by)
       VALUES ('ws-kill', ?, ?, 'read', 'user:test')`,
    ).bind(await encryptSecret("simulated-token"), new Date(Date.now() + 3_600_000).toISOString()).run();

    vi.stubEnv("LINEAR_OAUTH_CLIENT_ID", "id");
    vi.stubEnv("LINEAR_OAUTH_CLIENT_SECRET", "secret");
    vi.stubEnv("LINEAR_OAUTH_REDIRECT_URI", "http://localhost/callback");
    expect(await linearAccessToken("ws-kill")).toEqual({ kind: "ok", token: "simulated-token" });

    vi.stubEnv("LINEAR_OAUTH_CLIENT_ID", "");
    expect(await linearAccessToken("ws-kill")).toEqual({ kind: "reauthorize" });
  });
});
