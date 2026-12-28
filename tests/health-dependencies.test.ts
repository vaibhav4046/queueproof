import { describe, expect, it, vi } from "vitest";

vi.mock("../lib/server/runtime", () => ({
  runtimeEnv: () => ({
    DB: {},
    QUEUEPROOF_STORAGE_BACKEND: "libsql",
    QUEUEPROOF_STORAGE_DETAIL: "Connected to hosted libSQL (Turso).",
  }),
}));

describe("GET /api/health/dependencies without sign-in", () => {
  it("reports whether storage is configured and does not name the backend", async () => {
    const { GET } = await import("../app/api/health/dependencies/route");
    const body = await (await GET()).json();

    expect(body.dependencies.storage).toEqual({ configured: true });
    expect(JSON.stringify(body)).not.toMatch(/sqlite|libsql|turso|ephemeral/i);
  });
});
