/**
 * Wire format of the streamed /api/ask response: one JSON object per line.
 * Progress events carry names, counts and timings only. They carry no record text.
 * The last line is `done` with the same status and body as the plain JSON response.
 */
export const ASK_STREAM_TYPE = "application/x-ndjson";

export type AskStreamEvent =
  | { type: "stage"; stage: string }
  | { type: "tool_call"; callId: number; tool: "hydradb.query"; providers: string[]; mode: string; queryBy: string; phase: string }
  | { type: "tool_result"; callId: number; ok: boolean; records: number; latencyMs: number }
  | { type: "done"; status: number; body: unknown };

export type ToolCall = {
  callId: number;
  providers: string[];
  mode: string;
  queryBy: string;
  status: "running" | "ok" | "failed";
  records?: number;
  latencyMs?: number;
};

/** Fold one event into the list shown on screen. Returns a new list. */
export function applyToolEvent(calls: ToolCall[], event: AskStreamEvent): ToolCall[] {
  if (event.type === "tool_call") {
    const { callId, providers, mode, queryBy } = event;
    return [...calls, { callId, providers, mode, queryBy, status: "running" }];
  }
  if (event.type === "tool_result") {
    return calls.map((call) => call.callId === event.callId
      ? { ...call, status: event.ok ? "ok" : "failed", records: event.records, latencyMs: event.latencyMs }
      : call);
  }
  return calls;
}

/** Read the stream. Calls `onEvent` for progress and returns the final status and body. */
export async function readAskStream(
  body: ReadableStream<Uint8Array>,
  onEvent: (event: AskStreamEvent) => void,
): Promise<{ status: number; body: unknown }> {
  const reader = body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  for (;;) {
    const { value, done } = await reader.read();
    buffer += done ? decoder.decode() : decoder.decode(value, { stream: true });
    const lines = buffer.split("\n");
    buffer = lines.pop() ?? "";
    for (const line of lines) {
      if (!line.trim()) continue;
      const event = JSON.parse(line) as AskStreamEvent;
      if (event.type === "done") {
        await reader.cancel();
        return { status: event.status, body: event.body };
      }
      onEvent(event);
    }
    if (done) throw new Error("The answer stream ended early. Check History before you ask again.");
  }
}
