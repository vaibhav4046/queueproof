import { afterEach, describe, expect, it, vi } from "vitest";
import { HydraDbClient } from "../packages/hydradb/src/client";

describe("HydraDB reply that is not JSON", () => {
  afterEach(() => vi.unstubAllGlobals());

  // Routes answer with `response.status || 502`, and the screen reads 2xx as "saved".
  it.each([200, 202])("is a failure with status 502, not %s", async (status) => {
    vi.stubGlobal("fetch", async () => new Response("<html>gateway</html>", { status }));
    const reply = await new HydraDbClient({ apiKey: "simulated-key-not-real" }).request("/databases");
    expect(reply).toMatchObject({ ok: false, status: 502, data: null, errorCode: "INVALID_RESPONSE" });
  });
});

describe("HydraDB retries", () => {
  afterEach(() => vi.unstubAllGlobals());
  const client = () => new HydraDbClient({ apiKey: "simulated-key-not-real" });
  const replies = (...statuses: number[]) => {
    const fetchImpl = vi.fn(async () => new Response("{}", { status: statuses.shift() ?? 200 }));
    vi.stubGlobal("fetch", fetchImpl);
    return fetchImpl;
  };

  it.each([429, 500, 503])("tries a search again after %s", async (status) => {
    const fetchImpl = replies(status, 200);
    expect(await client().request("/query", { method: "POST", body: "{}" })).toMatchObject({ ok: true });
    expect(fetchImpl).toHaveBeenCalledTimes(2);
  });

  it("stops after two retries", async () => {
    const fetchImpl = replies(503, 503, 503, 503);
    expect(await client().request("/databases")).toMatchObject({ ok: false, status: 503 });
    expect(fetchImpl).toHaveBeenCalledTimes(3);
  });

  it("does not repeat a write, or a request that was refused", async () => {
    for (const [path, method, status] of [["/context/ingest", "POST", 500], ["/databases", "POST", 503], ["/query", "POST", 401]] as const) {
      const fetchImpl = replies(status);
      await client().request(path, { method, body: "{}" });
      expect(fetchImpl).toHaveBeenCalledTimes(1);
    }
  });
});
