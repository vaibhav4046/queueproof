import { describe, expect, it } from "vitest";
import { applyToolEvent, readAskStream, type AskStreamEvent, type ToolCall } from "../lib/ask-stream";

const chunks = (parts: string[]) => new ReadableStream<Uint8Array>({
  start(controller) {
    for (const part of parts) controller.enqueue(new TextEncoder().encode(part));
    controller.close();
  },
});

const call: AskStreamEvent = {
  type: "tool_call", callId: 1, tool: "hydradb.query", providers: ["slack"], mode: "fast", queryBy: "hybrid", phase: "primary",
};

describe("ask stream", () => {
  it("parses events that are split across network chunks", async () => {
    const text = `${JSON.stringify(call)}\n${JSON.stringify({ type: "done", status: 200, body: { ok: true } })}\n`;
    const seen: AskStreamEvent[] = [];
    const result = await readAskStream(chunks([text.slice(0, 17), text.slice(17)]), (event) => seen.push(event));
    expect(seen).toEqual([call]);
    expect(result).toEqual({ status: 200, body: { ok: true } });
  });

  it("fails when the stream ends without a result", async () => {
    await expect(readAskStream(chunks([`${JSON.stringify(call)}\n`]), () => {})).rejects.toThrow(/ended early/);
  });

  it("moves a tool call from running to its result without mutating the list", () => {
    const running = applyToolEvent([], call);
    const finished: ToolCall[] = applyToolEvent(running, { type: "tool_result", callId: 1, ok: false, records: 0, latencyMs: 12 });
    expect(running[0]!.status).toBe("running");
    expect(finished[0]).toMatchObject({ status: "failed", latencyMs: 12 });
  });
});
