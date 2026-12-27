-- What the importer reads from the QueueProof database, one query for each report table.
-- A Node test (tests/reporting-export.test.ts) runs each query on the product schema, so
-- a renamed column fails the build. No excerpt, question text, key or token is read.

-- table: ranking_run
SELECT workspace_id, id AS run_id, policy_version, completed_at
FROM ranking_runs;

-- table: ranking_item
SELECT ri.workspace_id, ri.ranking_run_id AS run_id, ri.task_id, ri.rank AS position,
       ri.final_score AS score, tc.title
FROM ranking_items ri
JOIN task_candidates tc ON tc.id = ri.task_id AND tc.workspace_id = ri.workspace_id;

-- table: citation
SELECT ri.workspace_id, ri.ranking_run_id AS run_id, ri.task_id, te.id AS citation_id, sr.provider,
       COALESCE(json_extract(sr.metadata_json, '$.source_external_id'), sr.external_id, sr.id) AS record_id,
       sr.source_timestamp AS source_at,
       COALESCE(json_extract(sr.metadata_json, '$.simulated'), 0) AS simulated
FROM ranking_items ri
JOIN task_evidence te ON te.task_id = ri.task_id AND te.workspace_id = ri.workspace_id
JOIN source_references sr ON sr.id = te.source_id AND sr.workspace_id = te.workspace_id;

-- table: triage
SELECT workspace_id, task_key, state, version, updated_at
FROM task_triage;

-- table: proposal
SELECT p.workspace_id, p.id AS proposal_id, p.status, p.risk_class, p.created_at,
       a.decided_at, x.status AS execution_status
FROM action_proposals p
LEFT JOIN action_approvals a ON a.proposal_id = p.id
LEFT JOIN action_executions x ON x.proposal_id = p.id;

-- table: query_run
SELECT workspace_id, id AS query_id, status, mode, call_count, latency_ms, created_at
FROM query_runs;
