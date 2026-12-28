import { briefMarkdown } from "../../../../lib/brief";
import { apiError, noStoreJson } from "../../../../lib/server/api";
import { briefForWorkspace } from "../../../../lib/server/brief";
import { requirePrivateControlActor, requireRequestActor } from "../../../../lib/server/identity";
import { requireWorkspaceForUser } from "../../../../lib/server/store";

/** The daily brief, as JSON or as a Markdown file (?format=markdown). Private. */
export async function GET(request: Request) {
  try {
    const actor = await requireRequestActor();
    requirePrivateControlActor(actor, "Daily brief");
    const workspace = await requireWorkspaceForUser(actor.id);
    const brief = await briefForWorkspace(String(workspace.id));
    const markdown = briefMarkdown(brief);
    if (new URL(request.url).searchParams.get("format") !== "markdown") {
      return noStoreJson({ ok: true, brief, markdown });
    }
    const day = (brief.builtAt ?? "").slice(0, 10) || "empty";
    return new Response(markdown, {
      headers: {
        "Content-Type": "text/markdown; charset=utf-8",
        "Content-Disposition": `attachment; filename="queueproof-brief-${day}.md"`,
        "Cache-Control": "no-store",
      },
    });
  } catch (error) {
    return apiError(error);
  }
}
