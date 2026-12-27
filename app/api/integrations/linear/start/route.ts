import { apiError } from "../../../../../lib/server/api";
import { requirePrivateControlActor, requireRequestActor } from "../../../../../lib/server/identity";
import { beginLinearAuthorization } from "../../../../../lib/server/linear-oauth";
import { requireOwnerWorkspaceForUser } from "../../../../../lib/server/store";

/** Send the workspace owner to Linear's consent screen. */
export async function GET() {
  try {
    const actor = await requireRequestActor();
    requirePrivateControlActor(actor, "Linear connection management");
    const workspace = await requireOwnerWorkspaceForUser(actor.id);
    const location = await beginLinearAuthorization(String(workspace.id), actor.id);
    return new Response(null, { status: 302, headers: { Location: location, "Cache-Control": "no-store" } });
  } catch (error) {
    return apiError(error);
  }
}
