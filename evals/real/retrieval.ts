/**
 * Local search for the measurement on real data: BM25, embeddings, and both merged.
 * The product searches with HydraDB. This is the baseline that needs no HydraDB account.
 */
export type Doc = { id: string; title: string; text: string };

const tokens = (text: string) => text.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? [];

/** Okapi BM25 with the usual constants. */
export function bm25Index(docs: Doc[], k1 = 1.2, b = 0.75) {
  const postings = new Map<string, Array<[number, number]>>();
  const lengths = docs.map((doc, index) => {
    const terms = tokens(`${doc.title} ${doc.text}`);
    const counts = new Map<string, number>();
    for (const term of terms) counts.set(term, (counts.get(term) ?? 0) + 1);
    for (const [term, count] of counts) postings.set(term, [...(postings.get(term) ?? []), [index, count]]);
    return terms.length;
  });
  const average = lengths.reduce((sum, n) => sum + n, 0) / docs.length;
  return (query: string, limit: number): Doc[] => {
    const scores = new Map<number, number>();
    for (const term of new Set(tokens(query))) {
      const list = postings.get(term);
      if (!list) continue;
      const idf = Math.log(1 + (docs.length - list.length + 0.5) / (list.length + 0.5));
      for (const [index, count] of list) {
        const weight = count * (k1 + 1) / (count + k1 * (1 - b + b * lengths[index]! / average));
        scores.set(index, (scores.get(index) ?? 0) + idf * weight);
      }
    }
    return [...scores].sort((x, y) => y[1] - x[1] || x[0] - y[0]).slice(0, limit).map(([index]) => docs[index]!);
  };
}

const unit = (vector: number[]) => {
  const norm = Math.hypot(...vector) || 1;
  return vector.map((value) => value / norm);
};

export function vectorIndex(docs: Doc[], vectors: number[][]) {
  const units = vectors.map(unit);
  return (query: number[], limit: number): Doc[] => {
    const q = unit(query);
    return units
      .map((vector, index) => [index, vector.reduce((sum, value, at) => sum + value * q[at]!, 0)] as const)
      .sort((x, y) => y[1] - x[1])
      .slice(0, limit)
      .map(([index]) => docs[index]!);
  };
}

/** Reciprocal rank fusion: a document that both lists place high wins. */
export function fuse(lists: Doc[][], limit: number, k = 60): Doc[] {
  const scores = new Map<string, { doc: Doc; score: number }>();
  for (const list of lists) {
    list.forEach((doc, rank) => {
      const entry = scores.get(doc.id) ?? { doc, score: 0 };
      entry.score += 1 / (k + rank + 1);
      scores.set(doc.id, entry);
    });
  }
  return [...scores.values()].sort((x, y) => y.score - x.score).slice(0, limit).map((entry) => entry.doc);
}
