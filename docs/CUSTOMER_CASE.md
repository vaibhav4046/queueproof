# Customer case (EXAMPLE, not a real customer)

This case is an example. The company, the people and the numbers of people are invented. No
real customer used QueueProof for it. It shows how I would take a request from a problem to a
release.

## Problem

A support engineering team of 12 people starts each day from the QueueProof priority queue.
The team lead reports four faults:

1. A person finishes a task. The next queue build shows it again.
2. Two people work on the same queue. The second click silently wins.
3. A question takes several seconds. The screen does not show what happens.
4. An approved change does not reach Linear. Only one deployment-wide key can write.

The lead also wants to see how priority moves over time, and a report that a manager can query.

## Specification and acceptance criteria

| # | Criterion | Proof |
| --- | --- | --- |
| A1 | A done mark stays after a rebuild when the evidence is the same. | `tests/carryover-eval.test.ts` |
| A2 | A done mark never hides new or changed evidence. | `tests/carryover-eval.test.ts` |
| A3 | Of two writes with the same version, the server accepts one. | `tests/carryover-eval.test.ts`, `integration/api.itest.ts` |
| A4 | The screen shows the mark at once, and rolls it back when the server refuses. | `integration/flow.e2e.ts` |
| A5 | Each chart number has a source and an "as of" time. | `integration/flow.e2e.ts` |
| A6 | The screen shows each retrieval call while it runs. | `integration/api.itest.ts` |
| A7 | A workspace owner connects Linear. Tokens are encrypted at rest. | `integration/api.itest.ts` |
| A8 | One approval creates at most one issue. | `integration/api.itest.ts` |
| A9 | A manager gets reports per workspace, with the time of the data. | `reporting/tests` |
| A10 | New and changed screens have no axe violations (WCAG 2.2 A and AA rules). | `integration/flow.e2e.ts` |

Out of scope: snooze, assignment, Slack as a write target, live sync into the reporting database.

## Rollout plan

The database changes only add tables (`drizzle/0004_curly_ricochet.sql`). The app creates them
at start-up. An older release ignores them.

| Step | Action | Continue when | Go back by |
| --- | --- | --- | --- |
| 1 | Deploy without the `LINEAR_OAUTH_*` settings. | `/api/health/live` is healthy. The queue loads. | Deploy the previous release. |
| 2 | The team lead uses done marks for two days. | No report of a hidden task. | Deploy the previous release. Marks stay in `task_triage`. |
| 3 | Register the Linear app and set the three settings. | The card shows "Connected". One test issue is correct in a test team. | Remove `LINEAR_OAUTH_CLIENT_ID`. No stored token is used. |
| 4 | All of the team use it. Run the reporting import each morning. | Reports match the app. | Stop the reporting service. The app does not depend on it. |

## Runbook

### Checks

| Question | Command or place |
| --- | --- |
| Is the app up? | `curl <origin>/api/health/live` |
| Can it reach storage? | `curl <origin>/api/health/ready` |
| Who changed a mark? | `SELECT * FROM audit_events WHERE operation = 'queue.triage' ORDER BY created_at DESC` |
| Did an issue reach Linear? | `SELECT * FROM action_executions ORDER BY created_at DESC` |
| How old is the report data? | The `asOf` field of each report |

### Symptoms

| Symptom | Cause | Action |
| --- | --- | --- |
| "This task changed after you loaded it." | Another session wrote first. | None. The screen shows the current state. |
| "The queue was rebuilt after you loaded it." | A new build replaced the tasks. | Reload the queue. |
| A done task is open again with "New evidence". | The evidence changed. | Read it. Mark it again if it is still done. |
| A task is open again and nothing changed. | Retrieval returned a different part of the record. This is a known limit. | Mark it again. |
| The card says "Connect again". | Linear refused the refresh token, or the settings are gone. | Check the settings, then connect again. |
| "Another approval is already executing this proposal." | A second click. | None. Check `action_executions`. |
| An execution has status `failed`. | Linear refused the write. The app does not retry. | Read the `error` column. Make a new proposal. |
| An execution stays `pending`. | The process stopped during the Linear call. | Look in Linear for the issue before you make a new proposal. |
| The answer stream "ended early". | The connection dropped. | Open History. The server completes and stores the answer. |

### Stop the integration now

1. Remove `LINEAR_OAUTH_CLIENT_ID` and restart. The app uses no stored token.
2. In Linear, open Settings and revoke the application. Linear then refuses all its tokens.
3. To delete the stored tokens, use "Disconnect Linear" before step 1.
