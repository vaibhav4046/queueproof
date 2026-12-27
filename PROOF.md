# Proof

Date of all runs: 2026-12-27. Commit: `cdf2b79` (last code change: `d561f0b`). Machine:
Windows 11, Node.js 24.22.3, .NET SDK 8.0.425, Docker Desktop. All data and providers are
**simulated**. CI on GitHub has **not** run for this branch, because the branch is not pushed.

## Baseline, before any change (`main`, `cf2520a`)

`pnpm test`

```
 Test Files  76 passed (76)
      Tests  680 passed (680)
```

`pnpm typecheck`, `pnpm lint` and `pnpm build` passed.

## After

`pnpm test`

```
 Test Files  83 passed (83)
      Tests  712 passed (712)
```

`pnpm typecheck`, `pnpm lint`, `pnpm build`, `pnpm eval:rag` (13 passed), `pnpm benchmark:router`,
`pnpm deploy:check`, `pnpm scan:secrets` (0 candidates) and `pnpm audit:dependencies`
(`No known vulnerabilities found`) passed.

## A done mark never hides new evidence, and carries when nothing changed

`pnpm eval:carryover`

```
MEASURED carry-over, 12 simulated rebuild cases
  same records                             expect carry  got carry
  provider returns another order           expect carry  got carry
  provider gives new chunk ids             expect carry  got carry
  case, spacing and punctuation change     expect carry  got carry
  unrelated record arrives                 expect carry  got carry
  one supporting record not returned       expect carry  got carry
  new record about the same task           expect reopen got reopen
  deadline moves in the text               expect reopen got reopen
  comment appended: fix regressed          expect reopen got reopen
  status changes, text does not            expect reopen got reopen
  record retitled                          expect reopen got reopen
  other part of the same record returned   expect carry  got reopen     <- wrong, known limit
  task row id            correct 5/12, hid new evidence 0, reopened without cause 7
  same title             correct 8/12, hid new evidence 3, reopened without cause 1
  evidence fingerprint   correct 11/12, hid new evidence 0, reopened without cause 1
MEASURED race at version 0: 25 writes reached the database, 1 accepted
MEASURED race at version 1: 25 writes reached the database, 1 accepted
      Tests  2 passed (2)
```

The race test was checked against a broken build. With `AND version = ?` replaced in
`lib/server/triage.ts`, the same command printed `MEASURED race at version 1: 25 writes reached
the database, 25 accepted` and failed. This was a manual check, not a committed command.

## API over HTTP, on the built app

`pnpm test:integration` (SQLite file)

```
MEASURED concurrency: 25 parallel writes -> 1 accepted, 24 rejected (409)
      Tests  13 passed (13)
```

`QP_LIBSQL_URL=http://127.0.0.1:3180 pnpm test:integration` (libSQL server in a container)

```
MEASURED concurrency: 25 parallel writes -> 1 accepted, 24 rejected (409)
      Tests  12 passed | 1 skipped (13)
```

The skipped test reads the SQLite file to check that tokens are encrypted.

## Browser flow and accessibility

`pnpm test:flow` (Google Chrome, 1280 x 900)

```
AXE queue with history: 0 violations
AXE queue after a rollback: 0 violations
AXE ask while retrieving: 0 violations
AXE ask with an answer: 0 violations
AXE approvals before connection: 0 violations
AXE approvals with Linear connected: 0 violations
AXE approvals after execution: 0 violations
      Tests  6 passed (6)
```

The first run found `label-content-name-mismatch` on four controls that existed before this
branch. They are fixed.

## Reporting API

`dotnet test reporting/tests/QueueProof.Reporting.Tests.csproj` (SQL Server 2022 Developer)

```
Passed!  - Failed:     0, Passed:     9, Skipped:     0, Total:     9
```

Container run at commit `9f4a85e`, on the database that the browser flow wrote:

```
Imported 41 rows.
no key -> 401
{"name":"queue-builds", ..., "simulated":true, "rows":[{"tasks":3,"averageScore":60.87,"topScore":69.13,"topScoreChange":null,"citations":3}, ...
{"name":"retrieval", ..., "rows":[{"status":"complete","questions":1,"averageCalls":1.000000,"p50LatencyMs":723,"p95LatencyMs":723}]}
```

The latency is from one question to a fake provider. It says nothing about real performance.

## Not proven

- A connection to the real Linear or the real HydraDB.
- The CI jobs on GitHub, and Node.js 22.13, which CI uses.
- An export from a hosted libSQL database into the reporting service.
- `pnpm test:e2e` (the older shell check) was not run.
