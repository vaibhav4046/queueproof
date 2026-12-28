# QueueProof

**Know what needs attention, with the evidence attached.**

[![CI](https://github.com/vaibhav4046/queueproof/actions/workflows/ci.yml/badge.svg?branch=main)](https://github.com/vaibhav4046/queueproof/actions/workflows/ci.yml)

> 🏆 **Winner - HydraDB x Connectors Hackathon.**

## The problem

A team's answer to "what do I do first today, and why?" is spread across chat, issue tracker,
code host and mail. Those sources disagree. A list is only usable if each line opens to the
record it came from, if it does not change without cause, and if it says when something is
missing. The user in mind is a person in a small software team who has to choose the next task.
No outside user has tried it.

QueueProof reads that evidence through HydraDB, ranks the work with fixed rules, and shows the
proof next to each task. It writes to another system only after a person approves the exact
change.

![The Today screen: the first task, its score and the list after it (simulated data)](docs/assets/today.png)

## Run it with one command

All records and both providers (HydraDB and Linear) are **simulated**. No account or key is
needed. You need Node.js 22.13 or newer, pnpm 10.33 and Google Chrome.

```bash
git clone https://github.com/vaibhav4046/queueproof && cd queueproof && corepack enable && pnpm install --frozen-lockfile && pnpm demo:simulated
```

The first run builds the app. Then it prints an address and a key for that run only, and serves
until Ctrl+C. [DEMO.md](DEMO.md) is a 2-minute script.

## A day with it

| You want to know | What you get |
| --- | --- |
| What do I do first? | The **Today** screen: open tasks, a score from 0 to 100, owner, deadline, proof. |
| Why that one? | The score parts, for example "affects a customer +25, missing owner -6". |
| What changed since yesterday? | The **daily brief**: new, up, down, gone, and "open again because of new evidence". |
| What is not known? | Tasks with no owner or deadline, and each source that did not answer. |
| I finished it. | **Mark done.** The mark stays through rebuilds, and leaves when new evidence arrives. |
| Ask a question | A cited answer, with each call to HydraDB shown while it runs. |
| Send it to the tracker | A Linear issue draft. Nothing is sent before you approve it. |
| Use it from an AI agent | MCP tools, among them `queueproof_daily_brief`. |

The daily brief is also a Markdown file and a CLI command. It uses no AI model, so the same
stored data gives the same text.

| Daily brief | On a phone |
| --- | --- |
| ![The daily brief: what to do first and why, with quotes from the sources](docs/assets/daily-brief.png) | ![The Today screen at phone width](docs/assets/phone.png) |

![A cited answer (simulated data)](docs/assets/answer.png)

![Priority score over queue builds, with the source and time of each number (simulated data)](docs/assets/queue-history.png)

## Scores

`pnpm scorecard` prints this table. All records are **simulated** and the cases are my own, so
the scores show how the rules behave. They do not show accuracy on real data. The "new
questions" were written by a separate AI agent that had read the records but not the answering
code, and were saved to git before any change to that code.

| Measure | Score | Command |
| --- | --- | --- |
| Done mark kept or reopened correctly | 11/12 cases, 0 hid new evidence | `pnpm eval:carryover` |
| Same queue for any record order | 30 builds gave 1 distinct queue | `pnpm eval:reliability` |
| Source faults that are visible or harmless | 10/10, 0 silent | `pnpm eval:reliability` |
| Records with orders removed by the filter | 4/6 (weak) | `pnpm eval:reliability` |
| Actions that those records caused | 0 | `pnpm eval:reliability` |
| Search: recall@5 on 30 questions | 0.972 | `pnpm eval:rag` |
| Search: answers with all facts | 26/30 | `pnpm eval:rag` |
| Search: cited sources that are correct | 0.460 (weak) | `pnpm eval:rag` |
| Search: refuses what it cannot answer | **2/12 (bad)** | `pnpm eval:rag` |
| New questions: answers with all facts | 20/30 | `pnpm eval:rag` |
| New questions: refuses what it cannot answer | **0/30 (bad)** | `pnpm eval:rag` |
| Router picks the expected mode | 42/42 (fixed cases) | `pnpm benchmark:router` |

`pnpm scorecard --ui` builds the app and adds three browser checks:

| Check | Result |
| --- | --- |
| Screen states at 1280 and 320 px with no axe, reflow, small-text or cut-off-text fault | 273 of 273 |
| Keyboard focus stops that can be seen and are not covered | 265 of 265 |
| Buttons and links that stay readable under the pointer | 123 of 123 |

`pnpm test:integration` sends 25 parallel writes to one task: 1 is accepted and 24 get 409.

### Optional: a model that checks the answer

The scores above use no model. Three settings (`QUEUEPROOF_JUDGE_URL`, `_MODEL`, `_API_KEY`)
turn on a check: a language model reads the cited records and says whether they state what was
asked. If not, the answer is withheld. The model cannot add or change text. **It is off by
default**, it costs money, it sends the question and those records to the provider, and public
visitors never trigger it.

`pnpm eval:judge`, with `gemini-3.5-flash-lite` (before -> with the check):

| Questions | Correct refusals | Refusals of answerable questions | Correct answers withheld |
| --- | --- | --- | --- |
| Development (42) | 2 -> 12 of 12 | 0 -> 1 of 30 | 1 |
| Held-out 1 (60) | 0 -> 30 of 30 | 1 -> 9 of 30 | 1 |
| Held-out 2 (60) | 2 -> 29 of 30 | 2 -> 6 of 30 | 2 |

Most refused answerable questions had answers that already missed the fact. That run made 155
calls, 356 tokens for each call, with p50 1.2 s and p95 4.6 s added. A model is not exact:
another run gave 30 of 30 on held-out 2.

## Two hard problems

### 1. A done mark that never hides new work

A queue build makes new task rows each time. So a "done" mark cannot stay on the row id. It
must stay on the evidence that the person saw, and two sessions must not overwrite each other.

```mermaid
graph LR
  B["Queue build"] --> E["Evidence of each task"]
  E --> F["Fingerprint: source record, text, state fields"]
  M[("task_triage: fingerprints seen, version")] --> R{"Any new fingerprint?"}
  F --> R
  R -- "no" --> K["Keep the mark"]
  R -- "yes" --> O["Open again: new evidence"]
  U["Click"] -- "expectedVersion" --> S["One SQL statement compares and writes"]
  S -- "1 row" --> M
  S -- "0 rows: 409" --> RB["Screen rolls back"]
```

| How a mark is carried | Correct | Hid new evidence | Reopened without cause |
| --- | --- | --- | --- |
| Task row id (no carry) | 5/12 | 0 | 7 |
| Same title | 8/12 | **3** | 1 |
| Evidence fingerprint (this design) | **11/12** | **0** | 1 |

The one wrong case: retrieval returns a different part of the same record, and the task opens
again. A false reopen costs one click. A hidden task loses work.

### 2. A source that fails must not look like "no work"

There were three silent faults. The code dropped a source that failed and said nothing (found
by reading the code). A gateway page with status 200 counted as "no records", and an empty reply
removed a source's tasks with no message (both measured by `pnpm eval:reliability`). All are
fixed.

```mermaid
graph LR
  Q["Build: one query for each source"] --> R{"Reply"}
  R -- "records" --> T["Tasks"]
  R -- "error, or not JSON" --> N["Source named on screen and in the brief"]
  R -- "all sources fail" --> K["Refuse the build, keep the last queue"]
  R -- "empty, but had records before" --> S["Source named: it went quiet"]
```

## Design decisions

- **Fixed rules rank the work, not a model.** A score can be replayed and explained. The cost: a
  rule misses wording that a model would understand.
- **The brief is a pure function of stored data.** It can be tested for exact text, and it
  cannot add a fact.
- **Source text is untrusted.** The brief escapes Markdown, so a message cannot put an image or
  a link into the file. No record can approve or send anything.
- **Show the gap, do not block the build.** One broken source must not freeze the queue.
- **Fingerprint the record text, not the extracted sentence.** A new sentence such as "the fix
  regressed" can leave the task sentence as it was.
- **Compare and write in one SQL statement.** A check in code followed by a write lets two
  requests pass.
- **SQLite and libSQL, not PostgreSQL.** That is what the product stores data in.
- **NDJSON over `fetch`, not Server-Sent Events.** The question is a POST body.
- **A broken Linear connection does not fall back to the deployment key.** The issue would be
  created by another identity.

## Limits

- The search scores come from lexical retrieval over 22 simulated records. They do not measure
  HydraDB retrieval, hosted latency or cost. I wrote both the questions and the records.
- **Without the model check, the app often answers a question it should refuse** (2 of 12 old
  questions and 0 of 30 new ones refused). It accepts a sentence that shares words with the
  question. A question about a salary returns sentences that name the person. Read the proof
  before you trust an answer. [A word rule was tried and not kept](evals/experiments/README.md).
- The model check was measured with one model on simulated records, written in English. If the
  model provider fails, the answer is shown with a note that it was not checked.
- A source that returns only a part of its records is not noticed. An empty source is named only
  if it had records in one of the last 20 builds.
- **The filter for records that give orders is a keyword list.** Rewording passes it. The
  protection is that a person approves each change.
- **No real HydraDB or Linear account was used.** The Linear OAuth and GraphQL calls run against
  a fake. `pnpm check:linear` compares the queries, the issue fields and the OAuth addresses with
  the real Linear API without a login. No signed-in call was made.
- The hosted app at <https://queueproof.vercel.app> ran `cde3a78` on 2026-12-28;
  `/api/health/live` shows the commit that it runs now. It needs sign-in. The signed-in screens were not tested there, and the model check is off there. The
  [earlier video](https://youtu.be/prKT-PC7NYw) shows the older interface.
- axe and these checks find only a part of accessibility faults. No screen reader was used.
- The browser checks run in Google Chrome only.
- The reporting copy for [the .NET API](reporting/README.md) is a manual full import.
- A mark has two states: open and done. There is no snooze.

## More in this repository

- [LEARN.md](LEARN.md): each part explained for an engineer and for a 5-year-old.
- [PROOF.md](PROOF.md): commands and their real output.
- [reporting/](reporting/README.md): .NET 8 reporting API on SQL Server 2022, with xUnit tests.
- [docs/CUSTOMER_CASE.md](docs/CUSTOMER_CASE.md): example customer case with spec and runbook.
- [docs/MCP_SESSION.md](docs/MCP_SESSION.md) and [RELEASE_EVIDENCE.md](RELEASE_EVIDENCE.md):
  receipts from the earlier release.

## Architecture

```mermaid
graph LR
  SL["Slack"]
  GH["GitHub"]
  LI["Linear"]
  GM["Gmail"]
  DOC["Documents - 346 page PDF"]
  CAT["HydraDB connector catalogue"]
  IDX["HydraDB document indexing"]
  RET["HydraDB retrieval"]
  PROOF["QueueProof connector proof gate"]
  PLAN["QueueProof query planner"]
  MERGE["Evidence merge"]
  SYN["Claim level synthesis"]
  RANK["Deterministic ranking"]
  APPR["Approval boundary"]
  WEB["Web workspace"]
  MCP["MCP endpoint"]
  LAB["API lab release artifacts"]
  TURSO["Turso libSQL receipts and audit"]

  SL --> CAT
  GH --> CAT
  LI --> CAT
  GM --> CAT
  DOC --> IDX
  CAT --> PROOF
  IDX --> PROOF
  PROOF --> PLAN
  PLAN --> RET
  RET --> MERGE
  MERGE --> SYN
  SYN --> RANK
  RANK --> APPR
  SYN --> WEB
  SYN --> MCP
  RANK --> WEB
  APPR --> SL
  APPR --> LI
  WEB --> LAB
  SYN --> TURSO
  APPR --> TURSO
  PROOF --> TURSO
```

Evidence flows one way — sources into HydraDB, HydraDB into retrieval, retrieval into cited
claims — and the only path back out to a provider runs through the approval boundary.

| Layer | Responsibility |
| --- | --- |
| Next.js 16 / React 19 | Product shell, API routes, and public/private boundaries |
| HydraDB | Provider catalogue, connector lifecycle, retrieval, and document indexing |
| Turso / libSQL | Durable workspace, receipt, queue, approval, execution, and audit state |
| `packages/retrieval` | Query planning, exact-ID lanes, and evidence normalization |
| `packages/ranking` | Pure, versioned priority scoring and explanations |
| `packages/actions` | Typed provider payloads, risk classification, and execution claims |
| MCP | Scoped agent access to the same workspace-bound product records |

Read [the architecture](docs/ARCHITECTURE.md) and [security model](docs/SECURITY.md) for the
data flow and trust boundaries.

## Routes

The hosted app needs sign-in. Signed out, every page below except `/method` shows the sign-in
screen (checked with GET requests on 2026-12-28). `pnpm demo:simulated` runs the screens locally
with simulated data.

| Route | Purpose |
| --- | --- |
| [`/`](https://queueproof.vercel.app/) | Ask a cited cross-source question |
| [`/queue`](https://queueproof.vercel.app/queue) | **Today** — review the ranked next-action queue |
| [`/evidence`](https://queueproof.vercel.app/evidence) | **Sources** — inspect connector and document receipts |
| [`/benchmarks`](https://queueproof.vercel.app/benchmarks) | **Proof tests** — compare measured retrieval outcomes |
| [`/replay`](https://queueproof.vercel.app/replay) | **History** — revisit questions and replay stored benchmark artifacts |
| [`/approvals`](https://queueproof.vercel.app/approvals) | **Review actions** — inspect proposed writes before execution |
| [`/developer`](https://queueproof.vercel.app/developer) | **Connect AI** — configure MCP clients and inspect the integration contract |
| [`/method`](https://queueproof.vercel.app/method) | Read the evaluation and trust methodology (no sign-in) |

After sign-in, start with **Ask**, open a citation receipt, then inspect the same source under
**Sources**. The **Proof tests** page publishes failures as `REVIEW`; it does not relabel them as
passes.

## What is implemented

1. A connector becomes retrieval-eligible only after HydraDB returns attributable records
   and QueueProof stores a proof receipt.
2. The query planner selects fast or thinking retrieval. Identifier-heavy questions can use
   parallel lexical and hybrid lanes before evidence is merged and deduplicated.
3. Answer claims point to stored receipts. Partial answers and abstentions expose what is
   missing, while conflicting source statements remain distinct.
4. Queue items are clustered without merging unrelated exact IDs, then scored by a pure,
   versioned ranking policy.
5. Execution packets carry evidence, constraints, score components, permissions, and a
   receipt hash.
6. Provider writes begin as proposals. Approval and a database-backed at-most-once claim are
   required before execution.

## Current-release measurements

QueueProof never carries benchmark numbers forward from an older deployment. The running
release identifies itself at [`/api/health/live`](https://queueproof.vercel.app/api/health/live),
and `/api/lab` publishes results only when an artifact is verified against that exact commit
SHA. `/api/lab` needs sign-in: a signed-out request gets 401.

A result is submission-safe only when all of these are true:

1. `health.release.commitSha` is present and `health.release.target` is `production`.
2. `lab.results.currentRelease.commitSha` equals the health SHA.
3. The relevant result has `status: "measured"`, contains non-empty cases, and identifies the
   same release.
4. Fast versus Thinking is quoted only when `modeComparison.comparable` is `true`.

If a current-release artifact is missing, the product says
`awaiting_current_release_measurement` instead of displaying a historical score. Judges and
recorders with an account should read exact pass counts, fact recall, latency, calls, and
weighted units from **Proof tests** on the deployed release. `REVIEW` remains a failed strict requirement.

The deterministic router suite is intentionally separate from live retrieval. Weighted units
compare relative query work; they are not dollars. See [connector proof](docs/CONNECTOR_PROOF.md),
[large-PDF proof](docs/LARGE_PDF_PROOF.md), and the
[evaluation methodology](docs/EVALUATION_METHODOLOGY.md).

## Public and owner boundaries

**Public access is off on the hosted deployment.** An anonymous visitor cannot read receipts,
ask questions or open the queue. When an operator turns public access on
(`QUEUEPROOF_PUBLIC_ACCESS=true`), visitors share one read-oriented workspace: they can inspect
receipts, ask bounded questions, and review queue packets. **Sign in** and **Create account** use
the branded Supabase magic-link flow; each external subject is provisioned a deterministic private QueueProof workspace whose
sources, documents, receipts, queue, and MCP clients are isolated from every other account.

Credential configuration, connector mutation, document uploads, proposal history, approvals,
MCP administration, and external writes require an authenticated workspace owner. The historic
[`/owner`](https://queueproof.vercel.app/owner) access-token flow is a transition path only and can
be used during hybrid development. A complete production Supabase configuration resolves to
Supabase-only web identity and disables legacy owner sign-in when the selectors are omitted; explicit
production `hybrid`, `legacy`, or legacy-enabled settings fail startup validation. Set
`QUEUEPROOF_AUTH_MODE=supabase` and `QUEUEPROOF_LEGACY_OWNER_SIGNIN=false` in Vercel when you want that
policy visible in deployment configuration. Only the Supabase publishable key reaches browser
JavaScript; service-role credentials and legacy session secrets do not.

`QUEUEPROOF_PUBLIC_WORKSPACE_ID` selects the exact public workspace, which must also contain an
explicit `user:public-access` membership. If either is missing, QueueProof fails closed instead of
guessing which tenant to expose—even when the database has only one workspace. Public queries are
rate-limited. Secrets are encrypted at rest and are never returned by the API.

Provision that membership once from a trusted operator shell with the production Turso variables
already loaded (standalone scripts do not automatically load `.env.local`):

```bash
pnpm public:provision -- --workspace ws_<exact-existing-id>
```

The command verifies the workspace exists, atomically upserts only the fixed public user and a
non-owner `member` role, records an audit event, and is safe to repeat. It never creates a
workspace and is never called by a request. Then set `QUEUEPROOF_PUBLIC_ACCESS=true` and the same
`QUEUEPROOF_PUBLIC_WORKSPACE_ID`, redeploy, and keep the exact workspace assertion in the release
gate. See [public workspace provisioning](docs/PUBLIC_WORKSPACE_PROVISIONING.md).

## Run locally

Requirements:

- Node.js 22.13 or newer
- pnpm 10.33.0 (declared in `package.json`)

```bash
corepack enable
pnpm install --frozen-lockfile
```

This part is for a run with your own providers. Copy `.env.example` to `.env.local`. For local-only development, the minimum configuration is:

```dotenv
QUEUEPROOF_ENCRYPTION_KEY=<at-least-32-random-characters>
QUEUEPROOF_ALLOW_LOCAL_IDENTITY=true
QUEUEPROOF_SQLITE_PATH=.data/queueproof.db
QUEUEPROOF_TEST_MODE=false
```

Then start the development server:

```bash
pnpm dev
```

For hosted storage, set `TURSO_DATABASE_URL` and `TURSO_AUTH_TOKEN` instead of
`QUEUEPROOF_SQLITE_PATH`. Add HydraDB credentials through the private Sources UI; do not commit
them to an environment file. `LINEAR_API_KEY` is optional and must be paired with
`QUEUEPROOF_LINEAR_EXECUTION_WORKSPACE_ID`; the deployment-wide key can execute only for that
exact workspace and only for the stable deployment-owner actor. Supabase personal workspaces never
inherit it. A hosted production multi-user deployment uses `NEXT_PUBLIC_SUPABASE_URL` and
`NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY`. With the web-auth selectors omitted, the complete production set resolves to `supabase` and disables legacy
owner sign-in; explicit unsafe production modes are rejected. Setting
`QUEUEPROOF_AUTH_MODE=supabase` and `QUEUEPROOF_LEGACY_OWNER_SIGNIN=false` remains the clearest
operator-visible configuration. Hybrid mode remains available only for deliberate development
migrations. Never commit those values. See
[remote MCP setup](docs/REMOTE_MCP_SETUP.md) for Supabase OAuth-server and ChatGPT setup.
The complete provider configuration is in [Supabase authentication setup](docs/SUPABASE_AUTH_SETUP.md).

## Claude Code plugin

The repository ships a plugin manifest (`.claude-plugin/`) whose MCP server is the public
read-only demo endpoint. **Public access is off at present.** The endpoint returns 404, so the
plugin cannot connect. For hosted access, sign in and use
[remote MCP setup](docs/REMOTE_MCP_SETUP.md).

```bash
claude plugin marketplace add vaibhav4046/queueproof
```

Then inside Claude Code run `/plugin install queueproof@queueproof`. The plugin registers the
`queueproof-demo` HTTP server (`https://queueproof.vercel.app/mcp/demo`), which exposes the
read-only `queueproof_search` tool. When public access is on, it answers from the operator's
connected reviewer workspace, which can hold real records and names. It uses the synthetic Helios
corpus only when no source is connected. It cannot sync
connectors or write anywhere. This is a repository-based install;
QueueProof is not claimed to be listed in any public plugin directory. For a local checkout,
`claude --plugin-dir .` loads the same manifest. Authenticated access to a personal workspace
uses the project MCP configuration in [remote MCP setup](docs/REMOTE_MCP_SETUP.md), not the
plugin.

## Verify

The pull-request CI workflow installs the committed lockfile and runs these deterministic
gates on Node.js 22.13:

```bash
pnpm audit:dependencies
pnpm scan:secrets
pnpm typecheck
pnpm lint
pnpm test
pnpm eval:rag
pnpm benchmark:router
pnpm build
pnpm deploy:check
```

Then:

```bash
pnpm scorecard            # the offline scores above
pnpm test:integration     # API over HTTP on the built app; set QP_LIBSQL_URL for a libSQL server
pnpm test:flow            # browser flow, every screen state, keyboard and pointer; needs Chrome
pnpm loadtest             # load test of a LOCAL server; see "Load test" below
pnpm check:linear         # our Linear requests against the real API, no login; needs network
pnpm screenshots          # take the pictures in this file again
```

`pnpm build` is the exact native Next.js webpack build used by Vercel. The historical
Cloudflare/vinext compatibility build remains available as `pnpm build:cloudflare`; it is not a
substitute for the production gate.

For local shell acceptance, start the built app in one terminal and run the check in another:

```bash
pnpm start
pnpm test:e2e
```

Live benchmarks are deliberately separate from CI because they query connected provider data:

```bash
pnpm benchmark:live -- --url https://queueproof.vercel.app --mode fast
pnpm benchmark:live -- --url https://queueproof.vercel.app --mode thinking
pnpm benchmark:live -- --url https://queueproof.vercel.app --mode auto
pnpm benchmark:pdf -- --url https://queueproof.vercel.app
```

The deterministic router benchmark is not presented as live-retrieval accuracy. Replay frames
are stored artifacts, not newly executed runs. Relative query units are not converted into
invented dollar costs.

### Load test

Measured on 28 December 2026, on a 4-CPU Xeon 2.1 GHz virtual machine with 15.7 GiB that also ran the
load tool. Simulated providers and data: 5 tasks, 112 rows in 34 tables, a 536 KiB SQLite file. 10
connections, 30 seconds for each path.

| Path | Requests/s | p95 | Errors |
|---|---|---|---|
| `GET /api/queue`, signed in (9,267 requests) | 309 | 42.8 ms | 0% |
| `GET /api/queue/brief`, signed in (6,487) | 216 | 51.5 ms | 0% |
| `GET /api/queue`, anonymous, must be 401 (25,897) | 863 | 14.8 ms | 0% |

This is a tiny data set on one local machine. It says nothing about the hosted site or about scale.

`scripts/load-test.mjs` uses [autocannon](https://github.com/mcollina/autocannon) against the
built app on your own machine, with simulated providers and a temporary SQLite file. It prints
requests per second, p95 latency, error rate, machine size and data size. It starts its own local
server and takes no address, so it cannot be aimed at the hosted site.

```bash
pnpm build && pnpm loadtest
```

## Evidence index

- [Canonical release evidence and sign-off](RELEASE_EVIDENCE.md)
- [Benchmark report](BENCHMARK_REPORT.md)
- [Evaluation methodology](docs/EVALUATION_METHODOLOGY.md)
- [Connector proof](docs/CONNECTOR_PROOF.md)
- [Large-PDF proof](docs/LARGE_PDF_PROOF.md)
- [Security model](docs/SECURITY.md)
- [Historical secret-scan receipt (superseded; CI scans each candidate commit)](audit/secret-scan-2026-08-05.md)
- [Historical dependency receipt (superseded; CI audits the current lockfile)](audit/dependency-audit-2026-08-04.md)
- [Judging matrix](docs/JUDGING_MATRIX.md)
- [Hackathon form answers](docs/HACKATHON_FORM.md)

## Honest boundaries

- Timestamped live results are a small observed sample, not an SLA.
- A `REVIEW` benchmark result is a failed strict requirement, not a partial pass.
- Live and large-document metrics are quoted only when `/api/lab` marks a same-release
  artifact as measured; otherwise the honest result is "awaiting measurement."
- Public users cannot mutate credentials, connectors, uploads, tokens, or external systems.
- A real provider write is proven only by a stored provider response identifier.
- Repository visibility must be verified in a signed-out browser before calling the source
  link public.
- Credentials previously exposed outside this repository must be rotated at their source even
  when repository secret scans are clean.

## License

[MIT](LICENSE)
