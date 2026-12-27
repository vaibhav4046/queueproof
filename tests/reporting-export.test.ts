/** The .NET reporting importer reads the product database. Keep its queries valid. */
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { requireDb } from "../lib/server/runtime";
import { ensureCoreSchema } from "../lib/server/store";

const queries = readFileSync("reporting/src/export-queries.sql", "utf8").split(/^-- table: /m).slice(1)
  .map((block) => [block.split("\n")[0]!.trim(), block.slice(block.indexOf("\n")).trim().replace(/;$/, "")] as const);

describe("reporting export queries", () => {
  it.each(queries)("runs on the product schema: %s", async (_table, query) => {
    await ensureCoreSchema();
    await expect(requireDb().prepare(query).all()).resolves.toMatchObject({ success: true });
  });

  it("covers every report table", () => {
    expect(queries.map(([table]) => table).sort())
      .toEqual(["citation", "proposal", "query_run", "ranking_item", "ranking_run", "triage"]);
  });

  it("reads no secret or free text", () => {
    expect(queries.map(([, query]) => query).join(" "))
      .not.toMatch(/encrypted|token|excerpt|sanitised_query|payload_json|\*/);
  });
});
