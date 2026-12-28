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
