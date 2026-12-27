import { apiError, noStoreJson } from "../../../../lib/server/api";
import { requirePrivateControlActor, requireRequestActor } from "../../../../lib/server/identity";
import { disconnectLinear, linearConnectionStatus } from "../../../../lib/server/linear-oauth";
import { audit, requireOwnerWorkspaceForUser } from "../../../../lib/server/store";

async function owner() {
  const actor = await requireRequestActor();
  requirePrivateControlActor(actor, "Linear connection management");
  const workspace = await requireOwnerWorkspaceForUser(actor.id);
  return { actor, workspaceId: String(workspace.id) };
}

export async function GET() {
  try {
    const { workspaceId } = await owner();
    return noStoreJson({ ok: true, ...(await linearConnectionStatus(workspaceId)) });
  } catch (error) {
    return apiError(error);
  }
}

export async function DELETE() {
  try {
    const { actor, workspaceId } = await owner();
    const { revoked } = await disconnectLinear(workspaceId);
    await audit({
      workspaceId, actorId: actor.id, operation: "linear.disconnect", outcome: "success",
      riskClass: "write", metadata: { revokedAtProvider: revoked },
    });
    return noStoreJson({ ok: true, revoked });
  } catch (error) {
    return apiError(error);
  }
}
