import { apiError, noStoreJson, readJson } from "../../../../lib/server/api";
import { requirePrivateControlActor, requireRequestActor } from "../../../../lib/server/identity";
import { requireOwnerWorkspaceForUser } from "../../../../lib/server/store";
import { setTriage } from "../../../../lib/server/triage";

/** Mark a queue task done, or open it again. A stale `expectedVersion` returns 409. */
export async function PATCH(request: Request) {
  try {
    const actor = await requireRequestActor();
    requirePrivateControlActor(actor, "Task triage");
    const workspace = await requireOwnerWorkspaceForUser(actor.id);
    const body = await readJson<{ packetId?: unknown; state?: unknown; expectedVersion?: unknown }>(request);
    const { packetId, state, expectedVersion } = body ?? {};
    if (
      typeof packetId !== "string" || !packetId || packetId.length > 200 ||
      (state !== "open" && state !== "done") ||
      !Number.isSafeInteger(expectedVersion) || (expectedVersion as number) < 0
    ) {
      return noStoreJson({ ok: false, error: "Send packetId, state (open or done) and expectedVersion." }, { status: 400 });
    }
    const result = await setTriage({
      workspaceId: String(workspace.id), actorId: actor.id, packetId, state,
      expectedVersion: expectedVersion as number,
    });
    if (!result.ok) {
      return noStoreJson({ ok: false, error: result.error, current: result.current }, { status: result.status });
    }
    return noStoreJson({ ok: true, triage: result.triage });
  } catch (error) {
    return apiError(error);
  }
}
