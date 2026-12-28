# QueueProof

**Know what needs attention, with the evidence attached.**

[![CI](https://github.com/vaibhav4046/queueproof/actions/workflows/ci.yml/badge.svg?branch=main)](https://github.com/vaibhav4046/queueproof/actions/workflows/ci.yml)

## The problem

A team's answer to "what do I do first today, and why?" is spread across chat, issue tracker,
code host, mail and documents. Those sources disagree. A list is only usable if each line opens
to the record it came from, if it does not change without cause, and if it says when something
is missing. The user in mind is a person in a small software team who has to choose the next
task. No outside user has tried it.

QueueProof connects those sources through [HydraDB](https://hydradb.com), which stores and
searches them. Fixed rules rank the work, each task and each answer shows its proof, and
nothing is written to another system until a person approves the exact change.

![The Today screen of a new owner: no source is connected, and nothing is invented](docs/assets/today.png)

| Sources | On a phone |
| --- | --- |
| ![The Sources screen: connect the sources that your HydraDB account can see](docs/assets/sources.png) | ![The Today screen at phone width](docs/assets/today-phone.png) |

These pictures are of the real app with a new, empty workspace (`pnpm screenshots`).

## Run it with one command

You need Node.js 22.13 or newer and pnpm 10.33.

```bash
git clone -b gap-proof-2 https://github.com/vaibhav4046/queueproof && cd queueproof && corepack enable && pnpm install --frozen-lockfile && pnpm local
```

It builds the app, then prints an address and an owner key. It listens on your computer only.
**To see your own work you need a HydraDB account and key.** Add the key under Sources. It is
stored encrypted. [DEMO.md](DEMO.md) is a 2-minute script.

`pnpm hydradb:check` stores one sentence in your HydraDB database and finds it again. It reads
`HYDRADB_API_KEY` and `HYDRADB_DATABASE` from `.env.local`.

## A day with it

| You want to know | What you get |
| --- | --- |
| What do I do first? | **Today**: open tasks, a score from 0 to 100, owner, deadline, proof. |
| Why that one? | The score parts, for example "affects a customer +25, missing owner -6". |
| What changed since yesterday? | The **daily brief**: new, up, down, gone, and "open again because of new evidence". |
| What is not known? | Tasks with no owner or deadline, and each source that did not answer. |
| I finished it. | **Mark done.** The mark stays through rebuilds, and leaves when new evidence arrives. |
| Ask a question | A cited answer over your sources and documents. |
| Send it to the tracker | A Linear issue draft. Nothing is sent before you approve it. |
| Use it from an AI agent | MCP tools, among them `queueproof_daily_brief`. |

## Results on real data

`pnpm eval:real` downloads the [SQuAD 2.0](https://rajpurkar.github.io/SQuAD-explorer/)
development set (Wikipedia text, questions written by people, CC BY-SA 4.0): 1,204 paragraphs,
152,399 words, 11,873 questions, about half with no answer in the text. It asks a seeded sample
with the shipped answer code. **The search here is a local word search (BM25), not HydraDB**, so
that anyone can run it without an account.

| Measure | No model | With the model check |
| --- | --- | --- |
| Right paragraph is first, of 500 | 79.4% | same search |
| Right paragraph is in the top 5, of 500 | 93.0% | same search |
| The true answer is in the reply, of 150 | 118 | 107 |
| Answerable but refused, of 150 | 5 | **31** |
| **Cannot be answered, and refused, of 150** | **7 (bad)** | **122** |

"The true answer is in the reply" means that the reply contains the words of a human answer. The
reply also holds other quoted sentences, so this does not show that a reader would pick the
right one. SQuAD paragraphs are short and clean. Long, messy documents are harder, and were not
measured.

The model check (`gemini-3.5-flash-lite`) is a trade. It refused 122 of 150 questions with no
answer, not 7. It also refused 31 of 150 that have an answer, not 5, and 11 fewer replies
contained the true answer.

The model check is optional. Set `QUEUEPROOF_JUDGE_URL`, `_MODEL` and `_API_KEY`: a language
model reads the cited records and says whether they state what was asked. If not, the answer is
withheld. The model cannot add or change text. It is **off by default**, it costs money, it
sends the question and those records to the provider, and public visitors never trigger it.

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

On 12 made-up cases that I wrote (`pnpm eval:carryover`):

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
- **HydraDB stores and searches, QueueProof decides.** Connectors, indexing and search are
  HydraDB. Ranking, proof, approval and audit are in this code. A read is tried again after
  429, 500 or 503, and a write is not, so that it cannot happen twice.
- **SQLite and libSQL, not PostgreSQL.** That is what the product stores data in.
- **NDJSON over `fetch`, not Server-Sent Events.** The question is a POST body.
- **A broken Linear connection does not fall back to the deployment key.** The issue would be
  created by another identity.

## Limits

- **No real HydraDB or Linear account was used in these tests.** The connector, queue and ask
  flows were tested against local stand-ins for both. Your own data has not been through them.
- **HydraDB search quality, speed and cost were not measured.** The real-data table uses a local
  word search.
- **Search by meaning was not measured.** `evals/real` can add embeddings and merge both
  searches. The free plan of the provider stopped at 1,000 texts, and about 2,000 are needed.
- **Without the model check, the app answers almost every question that it should refuse** (7 of
  150 refused). With the check, 28 of 150 still get an answer, and 1 in 5 good questions is
  refused. Read the proof before you trust an answer.
  [A word rule was tried and not kept](evals/experiments/README.md).
- A source that returns only a part of its records is not noticed. An empty source is named only
  if it had records in one of the last 20 builds.
- The filter for records that give orders is a keyword list. Rewording passes it. The
  protection is that a person approves each change.
- The hosted app at <https://queueproof.vercel.app> is built from `main`, which does not have the
  latest work of this branch. `/api/health/live` shows the commit that it runs. It needs sign-in,
  and the signed-in screens were not tested there. Public access is off.
- axe and these checks find only a part of accessibility faults. No screen reader was used. The
  browser checks run in Google Chrome only.
- A mark has two states: open and done. There is no snooze.

## Architecture

```mermaid
graph LR
  S["Slack, GitHub, Linear, Gmail, documents"] --> H["HydraDB: connect, index, search"]
  H --> G["Proof gate: does this record belong to this source?"]
  G --> A["Cited answer"]
  G --> Q["Fixed ranking rules: Today and the daily brief"]
  A --> U["Web and MCP"]
  Q --> U
  Q --> P["Draft change"] --> OK["A person approves"] --> W["Linear or Slack"]
  G --> DB[("SQLite or libSQL: proof, queue, approvals, audit")]
```

See [the architecture](docs/ARCHITECTURE.md) and [the security model](docs/SECURITY.md).

## Check it yourself

```bash
pnpm test                 # unit and API tests
pnpm eval:real            # the real-data table (downloads 4 MB)
pnpm eval:carryover       # the done-mark cases
pnpm eval:reliability     # record order, source faults, records that give orders
pnpm test:integration     # API over HTTP on the built app
pnpm test:flow            # browser flow, every screen state at 1280 and 320 px; needs Chrome
pnpm loadtest             # load test of a LOCAL server; see "Load test" below
pnpm check:linear         # our Linear requests against the real API, without a login
pnpm screenshots          # take the pictures again
```

The tests and `eval:rag`, `eval:carryover` and `eval:reliability` use made-up records, written
for the tests. Their scores show how the rules behave, not accuracy on real data.
[PROOF.md](PROOF.md) has the output.

## ## Connect an AI agent (MCP)

Sign in as the owner, open **ChatGPT**, and make a key under "Developer setup". Keys are bound
to one workspace and can be revoked. There is no MCP tool that executes a change. See
[remote MCP setup](docs/REMOTE_MCP_SETUP.md).

The repository also has a Claude Code plugin (`.claude-plugin/`) for the public read-only
endpoint. Public access is off at present, so it cannot connect.

## Host it

Set `TURSO_DATABASE_URL` and `TURSO_AUTH_TOKEN` for storage, `QUEUEPROOF_ENCRYPTION_KEY` (32
characters or more), and the two Supabase values for accounts. See
[Supabase setup](docs/SUPABASE_AUTH_SETUP.md) and [.env.example](.env.example). Never commit
those values.

## More in this repository

- [LEARN.md](LEARN.md): each part explained for an engineer and for a 5-year-old.
- [HANDOFF.md](HANDOFF.md): what to do next on your own computer.
- [reporting/](reporting/README.md): .NET 8 reporting API on SQL Server 2022, with xUnit tests.
- [docs/CUSTOMER_CASE.md](docs/CUSTOMER_CASE.md): example customer case with spec and runbook.

## License

[MIT](LICENSE)
