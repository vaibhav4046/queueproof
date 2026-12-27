/**
 * Linear OAuth 2.0 with PKCE, one connection per workspace.
 * Source: https://linear.app/developers/oauth-2-0-authentication
 *
 * The provider URLs are constants. No setting can send the client secret or a token to
 * another host.
 */
import { sha256 } from "../../packages/security/src";
import { decryptSecret, encryptSecret } from "./crypto";
import { requireDb, runtimeEnv } from "./runtime";
import { ensureCoreSchema } from "./store";

export const LINEAR_AUTHORIZE_URL = "https://linear.app/oauth/authorize";
export const LINEAR_TOKEN_URL = "https://api.linear.app/oauth/token";
export const LINEAR_REVOKE_URL = "https://api.linear.app/oauth/revoke";
/** The least scope that can create the issue that the owner approves. */
export const LINEAR_SCOPE = "read,issues:create";

const STATE_TTL_MS = 10 * 60_000;
/** Refresh a token this long before it expires. */
const REFRESH_MARGIN_MS = 60_000;

export function linearOAuthConfig() {
  const env = runtimeEnv() as Record<string, unknown>;
  const read = (key: string) => (typeof env[key] === "string" ? String(env[key]).trim() : "");
  const clientId = read("LINEAR_OAUTH_CLIENT_ID");
  const clientSecret = read("LINEAR_OAUTH_CLIENT_SECRET");
  const redirectUri = read("LINEAR_OAUTH_REDIRECT_URI");
  return clientId && clientSecret && redirectUri ? { clientId, clientSecret, redirectUri } : null;
}

const requireConfig = () => {
  const config = linearOAuthConfig();
  if (!config) throw new Response("Linear OAuth is not configured on this deployment.", { status: 503 });
  return config;
};

const randomUrlSafe = () => Buffer.from(crypto.getRandomValues(new Uint8Array(32))).toString("base64url");

export async function beginLinearAuthorization(workspaceId: string, userId: string): Promise<string> {
  const config = requireConfig();
  await ensureCoreSchema();
  const state = randomUrlSafe();
  const verifier = randomUrlSafe();
  const challenge = Buffer.from(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(verifier)))
    .toString("base64url");
  await requireDb().prepare(
    `INSERT INTO linear_oauth_states (state_hash, workspace_id, user_id, encrypted_code_verifier, expires_at)
     VALUES (?, ?, ?, ?, ?)`,
  ).bind(
    await sha256(state), workspaceId, userId, await encryptSecret(verifier),
    new Date(Date.now() + STATE_TTL_MS).toISOString(),
  ).run();
  return `${LINEAR_AUTHORIZE_URL}?${new URLSearchParams({
    client_id: config.clientId,
    redirect_uri: config.redirectUri,
    response_type: "code",
    scope: LINEAR_SCOPE,
    state,
    prompt: "consent",
    code_challenge: challenge,
    code_challenge_method: "S256",
  })}`;
}

type TokenResponse = { access_token?: string; refresh_token?: string; expires_in?: number; scope?: string | string[] };

async function tokenRequest(parameters: Record<string, string>): Promise<TokenResponse | null> {
  const config = requireConfig();
  const response = await fetch(LINEAR_TOKEN_URL, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded", Accept: "application/json" },
    body: new URLSearchParams({ ...parameters, client_id: config.clientId, client_secret: config.clientSecret }),
    signal: AbortSignal.timeout(15_000),
  });
  // 400 and 401 mean that Linear refused the grant. Any other failure, a rate limit
  // included, is worth a retry and must not end the connection.
  if (response.status === 400 || response.status === 401) return null;
  if (!response.ok) throw new Error(`Linear token endpoint responded ${response.status}.`);
  const token = await response.json() as TokenResponse;
  return token.access_token ? token : null;
}

const expiryOf = (token: TokenResponse) =>
  new Date(Date.now() + (token.expires_in ?? 86_400) * 1000).toISOString();

async function saveConnection(workspaceId: string, userId: string, token: TokenResponse) {
  const scope = Array.isArray(token.scope) ? token.scope.join(",") : token.scope ?? LINEAR_SCOPE;
  await requireDb().prepare(
    `INSERT INTO linear_connections
     (workspace_id, encrypted_access_token, encrypted_refresh_token, expires_at, scope, status, connected_by)
     VALUES (?, ?, ?, ?, ?, 'connected', ?)
     ON CONFLICT(workspace_id) DO UPDATE SET
       encrypted_access_token = excluded.encrypted_access_token,
       encrypted_refresh_token = excluded.encrypted_refresh_token,
       expires_at = excluded.expires_at, scope = excluded.scope, status = 'connected',
       connected_by = excluded.connected_by, updated_at = CURRENT_TIMESTAMP`,
  ).bind(
    workspaceId,
    await encryptSecret(token.access_token!),
    token.refresh_token ? await encryptSecret(token.refresh_token) : null,
    expiryOf(token),
    scope,
    userId,
  ).run();
}

/** Exchange the code from the callback. Returns false when the state or code is refused. */
export async function completeLinearAuthorization(input: {
  workspaceId: string; userId: string; code: string; state: string;
}): Promise<boolean> {
  const config = requireConfig();
  await ensureCoreSchema();
  const db = requireDb();
  const stateHash = await sha256(input.state);
  // One UPDATE claims the state, so a replayed callback cannot use it again.
  const claimed = await db.prepare(
    `UPDATE linear_oauth_states SET consumed_at = ? WHERE state_hash = ? AND workspace_id = ?
     AND user_id = ? AND consumed_at IS NULL AND expires_at > ?`,
  ).bind(new Date().toISOString(), stateHash, input.workspaceId, input.userId, new Date().toISOString()).run();
  if (claimed.meta.changes !== 1) return false;
  const row = await db.prepare(`SELECT encrypted_code_verifier AS verifier FROM linear_oauth_states WHERE state_hash = ?`)
    .bind(stateHash).first<{ verifier: string }>();
  const token = await tokenRequest({
    grant_type: "authorization_code",
    code: input.code,
    redirect_uri: config.redirectUri,
    code_verifier: await decryptSecret(row!.verifier),
  });
  if (!token) return false;
  await saveConnection(input.workspaceId, input.userId, token);
  return true;
}

type ConnectionRow = {
  accessToken: string; refreshToken: string | null; expiresAt: string; scope: string;
  status: string; connectedBy: string; updatedAt: string;
};

async function connectionRow(workspaceId: string) {
  await ensureCoreSchema();
  return requireDb().prepare(
    `SELECT encrypted_access_token AS accessToken, encrypted_refresh_token AS refreshToken,
            expires_at AS expiresAt, scope, status, connected_by AS connectedBy, updated_at AS updatedAt
     FROM linear_connections WHERE workspace_id = ? LIMIT 1`,
  ).bind(workspaceId).first<ConnectionRow>();
}

/** Safe to return to the browser. It holds no token. */
export async function linearConnectionStatus(workspaceId: string) {
  const row = await connectionRow(workspaceId);
  return {
    configured: Boolean(linearOAuthConfig()),
    status: (row?.status ?? "not_connected") as "not_connected" | "connected" | "reauthorize_required",
    scope: row?.scope ?? null,
    asOf: row?.updatedAt ?? null,
  };
}

export type LinearToken =
  | { kind: "none" }
  | { kind: "reauthorize" }
  | { kind: "ok"; token: string };

/** The workspace's token, refreshed when it is about to expire. */
export async function linearAccessToken(workspaceId: string): Promise<LinearToken> {
  const row = await connectionRow(workspaceId);
  if (!row) return { kind: "none" };
  // Removing the OAuth settings is the kill switch: no stored token is used.
  if (!linearOAuthConfig() || row.status !== "connected") return { kind: "reauthorize" };
  if (Date.parse(row.expiresAt) - Date.now() > REFRESH_MARGIN_MS) {
    return { kind: "ok", token: await decryptSecret(row.accessToken) };
  }
  // Linear accepts a repeat of one refresh token for 30 minutes, so two concurrent
  // refreshes do not break the connection. Each write below applies only while the row
  // still holds the refresh token that was read. So a refresh cannot undo a disconnect
  // or damage a new connection.
  const token = row.refreshToken
    ? await tokenRequest({ grant_type: "refresh_token", refresh_token: await decryptSecret(row.refreshToken) })
    : null;
  if (!token) {
    await requireDb().prepare(
      `UPDATE linear_connections SET status = 'reauthorize_required', updated_at = CURRENT_TIMESTAMP
       WHERE workspace_id = ? AND encrypted_refresh_token IS ?`,
    ).bind(workspaceId, row.refreshToken).run();
    return { kind: "reauthorize" };
  }
  const saved = await requireDb().prepare(
    `UPDATE linear_connections SET encrypted_access_token = ?, encrypted_refresh_token = ?, expires_at = ?,
     updated_at = CURRENT_TIMESTAMP WHERE workspace_id = ? AND encrypted_refresh_token = ?`,
  ).bind(
    await encryptSecret(token.access_token!),
    token.refresh_token ? await encryptSecret(token.refresh_token) : null,
    expiryOf(token),
    workspaceId,
    row.refreshToken,
  ).run();
  if (saved.meta.changes === 1) return { kind: "ok", token: token.access_token! };
  // Another request changed the row. Use what it left. A removed connection stays
  // removed, and it does not fall back to the deployment key.
  return (await connectionRow(workspaceId)) ? linearAccessToken(workspaceId) : { kind: "reauthorize" };
}

/** Revoke at Linear, then delete. The local token goes even when Linear is down. */
export async function disconnectLinear(workspaceId: string): Promise<{ revoked: boolean }> {
  const row = await connectionRow(workspaceId);
  if (!row) return { revoked: false };
  let revoked = false;
  try {
    const stored = row.refreshToken ?? row.accessToken;
    const response = await fetch(LINEAR_REVOKE_URL, {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        token: await decryptSecret(stored),
        token_type_hint: row.refreshToken ? "refresh_token" : "access_token",
      }),
      signal: AbortSignal.timeout(15_000),
    });
    revoked = response.ok;
  } catch {
    revoked = false;
  }
  await requireDb().prepare(`DELETE FROM linear_connections WHERE workspace_id = ?`).bind(workspaceId).run();
  return { revoked };
}
