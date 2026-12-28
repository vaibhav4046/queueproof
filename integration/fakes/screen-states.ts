// SIMULATED API ANSWERS for the screen sweep. They put a screen into a state that the
// fake providers cannot produce. Nothing here is a measurement or a real record.
const at = "2026-01-15T09:00:00.000Z";
const sha = "0".repeat(40);

export const connector = (id: string, provider: string, state: string) => ({
  id, hydradbConnectorId: `sim-${provider}`, provider, name: `${provider} ${state} (simulated)`, database: "work",
  collection: null, state, verificationStage: null, canaryResultCount: null, verifiedAt: null,
  lastSuccessfulSyncAt: at, lastError: state === "failed" ? "The provider refused the token (simulated)." : null,
});

export const CONNECTORS = [
  connector("c1", "slack", "data_verified"),
  connector("c2", "linear", "connector_created"),
  connector("c3", "github", "resources_selected"),
  connector("c4", "gmail", "initial_sync_running"),
  connector("c5", "notion", "failed"),
];

export const DOCUMENTS = ["indexed", "processing", "validated", "failed"].map((stage, index) => ({
  id: `d${index}`, filename: `simulated-runbook-with-a-long-name-${stage}.pdf`, mime: "application/pdf",
  byteSize: 2_400_000, contentHash: "a".repeat(64), database: "work", hydradbSourceId: `sim-source-${index}`,
  pageCount: 12, indexedAt: stage === "indexed" ? at : null, processingDurationMs: stage === "indexed" ? 4000 : null,
  stage, error: stage === "failed" ? "The file has no text (simulated)." : null, createdAt: at, sourceReceiptPresent: true,
}));

const proposal = (id: string, title: string, extra: Record<string, unknown>) => ({
  id, provider: "linear", actionType: "create_issue", createdAt: at, riskClass: "medium", status: "proposed",
  payloadJson: JSON.stringify({ title, description: "Simulated description.", teamId: "simulated-team" }),
  evidenceIdsJson: JSON.stringify(["simulated-evidence-1"]), decision: null, executionStatus: null,
  executionError: null, ...extra,
});

export const PROPOSALS = [
  proposal("p1", "Waiting proposal (simulated)", {}),
  proposal("p2", "Approved proposal (simulated)", { decision: "approved", status: "approved" }),
  proposal("p3", "Executed proposal (simulated)", { decision: "approved", status: "executed", executionStatus: "succeeded" }),
  proposal("p4", "Failed proposal (simulated)", { decision: "approved", executionStatus: "failed", executionError: "Linear refused the team (simulated)." }),
];

const row = (index: number, pass: boolean, mode: string) => ({
  id: `case-${index}`, runId: `run-${index}`, label: `Simulated case ${index}`, question: `Simulated question number ${index}?`,
  expected: "Simulated expected answer.", actual: "Simulated observed answer.", pass, mode, latencyMs: 1200 + index,
  callCount: 2, sources: 3, providers: ["slack", "linear"], costUnits: 3, relevancePrecision: 1, irrelevantClaimRate: 0,
});

const summary = { status: "measured", cases: 2, passed: 1, requiredFactAccuracy: 0.5, citationPrecision: 1,
  citationCompleteness: 1, p50LatencyMs: 1200, p95LatencyMs: 1400, meanCalls: 2, totalCostUnits: 6,
  release: { commitSha: sha, commitRef: "simulated" } };
const modeCase = { pass: true, requiredFactRecall: 1, latencyMs: 1200, callCount: 2, costUnits: 3 };

/** A filled benchmark page and replay list. Every value is invented for the layout check. */
export const LAB = {
  results: {
    generatedAt: at,
    currentRelease: { commitSha: sha, commitRef: "simulated" },
    fixture: { metrics: { router: { correct: 40, total: 42, accuracy: 40 / 42 }, perCategory: { lookup: { total: 10, correct: 9, accuracy: 0.9 } } } },
    live: {
      status: "measured", target: "https://simulated.example", generatedAt: at, cases: 2, release: { commitSha: sha },
      connectors: ["slack", "linear", "github"], latencyMs: { p50: 1200, p95: 1400 },
      quality: { requiredFactRecall: 0.5, citationCompleteness: 1, citationPrecision: 1, unsupportedClaimRate: 0, relevancePrecision: 1, irrelevantClaimRate: 0, zeroIrrelevantClaims: true },
      rows: [row(1, true, "fast"), row(2, false, "thinking")],
    },
    modeComparison: {
      status: "measured", note: "Simulated comparison.", comparable: true, fast: summary, thinking: summary,
      deltas: { thinkingMinusFastPasses: 0, thinkingMinusFastFactAccuracy: 0, thinkingMinusFastP50LatencyMs: 100, thinkingToFastP50LatencyRatio: 1.1, thinkingMinusFastMeanCalls: 1, thinkingMinusFastCostUnits: 1 },
      rows: [{ id: "case-1", label: "Simulated case 1", fast: modeCase, thinking: { ...modeCase, pass: false } }],
    },
    pdf: {
      status: "measured", generatedAt: at, document: { filename: "simulated-handbook.pdf", pages: 346, sha256: "b".repeat(64) },
      cases: 6, passed: 5, canaries: { beginning: true, middle: true, end: false }, latencyMs: { p50: 900, p95: 1500 },
      quality: { requiredFactRecall: 0.8, citationCompleteness: 1, relevancePrecision: 1, irrelevantClaimRate: 0, zeroIrrelevantClaims: true },
      crossSource: { pass: false, relevancePrecision: 0.5, irrelevantClaimRate: 0.5 }, release: { commitSha: sha },
    },
  },
};
