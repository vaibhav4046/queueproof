import { apiError } from "../../../../../lib/server/api";
import { requirePrivateControlActor, requireRequestActor } from "../../../../../lib/server/identity";
import { completeLinearAuthorization, linearOAuthConfig } from "../../../../../lib/server/linear-oauth";
import { audit, requireOwnerWorkspaceForUser } from "../../../../../lib/server/store";

/** Linear sends the browser back here with a code and the state that we issued. */
export async function GET(request: Request) {
  try {
    const actor = await requireRequestActor();
    requirePrivateControlActor(actor, "Linear connection management");
    const workspace = await requireOwnerWorkspaceForUser(actor.id);
    const config = linearOAuthConfig();
    if (!config) throw new Response("Linear OAuth is not configured on this deployment.", { status: 503 });

    const query = new URL(request.url).searchParams;
    const code = query.get("code") ?? "";
    const state = query.get("state") ?? "";
    let outcome: "connected" | "denied" | "failed" = query.get("error") ? "denied" : "failed";
    if (!query.get("error") && code && state && code.length < 2_000 && state.length < 200) {
      const connected = await completeLinearAuthorization({
        workspaceId: String(workspace.id), userId: actor.id, code, state,
      });
      outcome = connected ? "connected" : "failed";
    }
    await audit({
      workspaceId: String(workspace.id), actorId: actor.id, operation: "linear.connect",
      outcome: outcome === "connected" ? "success" : "failure", riskClass: "write", metadata: { result: outcome },
    });
    // The configured origin, not the Host header, decides where the browser goes.
    const location = new URL(`/approvals?linear=${outcome}`, config.redirectUri).toString();
    return new Response(null, { status: 302, headers: { Location: location, "Cache-Control": "no-store" } });
  } catch (error) {
    return apiError(error);
  }
}
