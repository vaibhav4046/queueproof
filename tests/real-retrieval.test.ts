import { describe, expect, it } from "vitest";
import { bm25Index, fuse, vectorIndex, type Doc } from "../evals/real/retrieval";

const docs: Doc[] = [
  { id: "a", title: "Release", text: "The release moved to Friday because the signing key expired." },
  { id: "b", title: "Lunch", text: "The team lunch is on Friday." },
  { id: "c", title: "Keys", text: "Rotate the signing key every ninety days. The signing key is in the vault." },
];
const ids = (found: Doc[]) => found.map((doc) => doc.id);

describe("local search used to measure real data", () => {
  it("BM25 ranks the record with the rare words first and leaves out records with none", () => {
    const search = bm25Index(docs);
    expect(ids(search("why did the release move", 3))[0]).toBe("a");
    expect(ids(search("signing key vault", 3))).toEqual(["c", "a"]);
    expect(search("volcano", 3)).toEqual([]);
  });

  it("vector search orders by the angle, not the length", () => {
    const search = vectorIndex(docs, [[0, 10], [1, 1], [5, 0]]);
    expect(ids(search([1, 0], 3))).toEqual(["c", "b", "a"]);
  });

  it("rank fusion puts a record that both lists like above one that only one list likes", () => {
    const [a, b, c] = docs as [Doc, Doc, Doc];
    expect(ids(fuse([[a, b], [c, b]], 3))).toEqual(["b", "a", "c"]);
  });
});
