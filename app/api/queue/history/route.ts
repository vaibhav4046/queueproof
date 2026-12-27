import { apiError, noStoreJson } from "../../../../lib/server/api";
import { requirePrivateControlActor, requireRequestActor } from "../../../../lib/server/identity";
import { queueHistoryForWorkspace } from "../../../../lib/server/queue-history";
import { requireWorkspaceForUser } from "../../../../lib/server/store";

/** Priority score per task across queue builds. Private: it carries record titles. */
export async function GET() {
  try {
    const actor = await requireRequestActor();
    requirePrivateControlActor(actor, "Queue history");
    const workspace = await requireWorkspaceForUser(actor.id);
    return noStoreJson({ ok: true, ...(await queueHistoryForWorkspace(String(workspace.id))) });
  } catch (error) {
    return apiError(error);
  }
}
