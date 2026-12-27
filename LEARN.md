# Learn: the parts of this branch

Each part has two explanations: (a) for an AI engineer, (b) for a 5-year-old.

## 1. Carry-over of a done mark (`lib/server/task-identity.ts`)

(a) Each build creates new row ids. The mark stores a set of SHA-256 fingerprints of the
evidence: provider, record id, normalised title and text, and state fields. A rebuilt task keeps
the mark when its fingerprint set is a subset of the stored set. A new fingerprint opens it.
The rule is biased: a false reopen is cheap, a false carry is expensive.

(b) You put a sticker on a finished drawing. Someone copies all your drawings onto new paper.
You put the sticker back on the same picture. If someone added a new line to the picture, you do
not put the sticker back. You look first.

## 2. Optimistic concurrency and rollback (`lib/server/triage.ts`, `lib/optimistic-triage.ts`)

(a) Each mark has a version. The client sends the version that it saw. `UPDATE ... WHERE
version = ?` compares and writes in one statement. The client applies the change at once and
restores the server's state on a 409.

(b) Two children want to move the same toy. The toy has a number. You may move it only if you
know the number. After each move the number changes. The second child hears "look again".

## 3. Score history (`lib/server/queue-history.ts`)

(a) The series is grouped by cited source records across the last 20 runs. Each point keeps the
run time, the primary record and that record's own time. The chart is inline SVG with a table.

(b) Each day you measure how tall a plant is. You write the height, the day, and who measured.

## 4. Streamed tool status (`app/api/ask/route.ts`, `lib/ask-stream.ts`)

(a) With `Accept: application/x-ndjson` the route writes one JSON line per stage and tool call
into a `TransformStream`, then the normal status and body. Progress lines carry no record text.
`no-transform` stops compression buffers. A test holds the provider and checks that the first
line arrives first.

(b) When you order food, the cook calls out "bread is in" and "soup is on". You do not wait in
silence until the end.

## 5. Linear OAuth (`lib/server/linear-oauth.ts`)

(a) Authorization code with PKCE. The state is hashed, bound to user and workspace, and used
once. Tokens are AES-GCM encrypted. A refresh writes only if the row still holds the token that
was read, so it cannot undo a disconnect.

(b) You do not give your house key to a helper. The door gives the helper a small ticket that
opens one box. You can take the ticket back.

## 6. Fake providers and integration tests (`integration/`)

(a) `node --import preload.mjs` rewrites `fetch` for the two provider hosts to a local fake. The
product code and its SSRF guard do not change. The same tests run on a SQLite file and on a
libSQL server.

(b) You practise a phone call with a toy phone. The words are the same. Nobody real answers.

## 7. Reporting API (`reporting/`)

(a) An ETL copies six tables into SQL Server in one transaction. Reports use `LAG`, window
aggregates and `PERCENTILE_CONT`. The API key is compared in constant time.

(b) You copy your shop's notebook into a big ledger. In the ledger it is easy to count and
compare, and you do not disturb the shop.

## Interview questions

1. **Why not key the mark on the title?** A title stays while the record changes. In my
   measurement, a title key hid new evidence in 3 of 12 cases.
2. **Why is a check in code not enough for concurrency?** Two requests can read the same version
   before either writes. When I removed the SQL condition, 25 of 25 writes were accepted.
3. **Why PKCE when you also have a client secret?** It binds the code to the browser flow that
   started it. A stolen code is useless without the verifier.
4. **What happens if the process stops during the Linear call?** The execution row stays
   `pending`. There is no automatic retry, so there is no second issue. A person must check
   Linear. An idempotency key at the provider would be better.
5. **What would you change for a large team?** Index triage lookups by fingerprint instead of
   reading all rows of a workspace, and copy to the reporting database incrementally.
