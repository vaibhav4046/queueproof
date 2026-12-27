/** Regression tests for four findings of the security review of this branch. */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { encryptSecret } from "../lib/server/crypto";
import { disconnectLinear, linearAccessToken, linearConnectionStatus } from "../lib/server/linear-oauth";
import { publicDtoForActor } from "../lib/server/public-dto";
import { requireDb } from "../lib/server/runtime";
import { ensureCoreSchema } from "../lib/server/store";
import { resolveDecision } from "../lib/server/task-identity";

describe("public sandbox", () => {
  it("does not receive the owner's triage marks or their evidence hashes", () => {
    const queue = { items: [{ title: "Task", triage: { state: "done", version: 1, taskKey: "abc123" } }] };
    const shown = JSON.stringify(publicDtoForActor({ id: "user:public-access" }, queue));
    expect(shown).toContain("Task");
    expect(shown).not.toMatch(/triage|abc123/);
  });
});

describe("a row whose evidence moved on", () => {
  it("still resolves by its key, so the task can be marked again", () => {
    const row = { taskKey: "a", state: "done" as const, version: 2, evidenceKeys: ["a2", "d"], updatedAt: "" };
    expect(resolveDecision(["a"], [row]))
      .toEqual({ state: "open", version: 2, taskKey: "a", changedSinceDecision: true });
  });
});

describe("token refresh", () => {
  const connect = async (workspaceId: string) => {
    await ensureCoreSchema();
    await requireDb().prepare(
      `INSERT INTO linear_connections
       (workspace_id, encrypted_access_token, encrypted_refresh_token, expires_at, scope, connected_by)
       VALUES (?, ?, ?, ?, 'read', 'user:test')`,
    ).bind(workspaceId, await encryptSecret("old"), await encryptSecret("refresh"), new Date().toISOString()).run();
  };
  const answer = (status: number) => new Response(
    JSON.stringify({ access_token: "new", refresh_token: "next", expires_in: 3600 }), { status });

  beforeEach(() => {
    vi.stubEnv("QUEUEPROOF_ENCRYPTION_KEY", "review-findings-test-key-material-32-chars");
    vi.stubEnv("LINEAR_OAUTH_CLIENT_ID", "id");
    vi.stubEnv("LINEAR_OAUTH_CLIENT_SECRET", "secret");
    vi.stubEnv("LINEAR_OAUTH_REDIRECT_URI", "http://localhost/callback");
  });
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
  });

  it("keeps the connection when Linear rate limits the refresh", async () => {
    await connect("ws-429");
    vi.stubGlobal("fetch", async () => answer(429));
    await expect(linearAccessToken("ws-429")).rejects.toThrow(/429/);
    expect((await linearConnectionStatus("ws-429")).status).toBe("connected");
  });

  it("does not restore a connection that was removed during the refresh", async () => {
    await connect("ws-gone");
    vi.stubGlobal("fetch", async (url: string) => {
      if (url.endsWith("/token")) await disconnectLinear("ws-gone");
      return answer(200);
    });
    expect(await linearAccessToken("ws-gone")).toEqual({ kind: "reauthorize" });
    expect((await linearConnectionStatus("ws-gone")).status).toBe("not_connected");
  });
});
