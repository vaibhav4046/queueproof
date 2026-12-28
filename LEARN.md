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

## 6. Daily brief (`lib/brief.ts`)

(a) A pure function from the stored queue, the last two builds and undecided proposals to a
report. No model and no clock inside, so a test can compare the exact text. Source text is
untrusted: the Markdown writer escapes link, image and HTML characters, or a message could add
a tracking image to the file.

(b) It is a school diary that fills itself. It says "do this first, because...", "this is new",
and "nobody wrote whose job this is". It never makes up a line.

## 7. Failing loudly (`pnpm eval:reliability`)

(a) Fault injection: the fake provider returns 500, 429, a connection error, an HTML page with
status 200, and an empty reply. For each one, the test asks: is the loss visible? Also a
determinism check: 30 shuffled inputs must give one output.

(b) You ask three friends for their shopping items. One friend does not answer. A bad list just
gets shorter. A good list says "Sam did not answer".

## 8. Testing screens, not pages (`integration/states.e2e.ts`)

(a) axe checks only what is on screen. So each state (menu, dialog, loading, error, read-only) is
reached on purpose, and waits for text that only that state has. Extra checks find what axe
does not: text shrunk inside an SVG, text cut off by CSS, sideways scroll, and hidden focus.

(b) To check that a house is safe, you open each door. Looking at the front door is not enough.

## 9. A control in a test (`tests/reliability-eval.test.ts`)

(a) The first version of the injection test reported 6 of 6 blocked. The test records were not
tasks, so they stayed out for another reason. A control (the same task without the order) must
appear. The real result was 4 of 6.

(b) To test if an umbrella keeps you dry, first make sure that it is raining.

## 10. A held-out set (`evals/fixtures/rag-heldout.json`)

(a) A rule raised correct refusals from 2 to 9 of 12 on the cases that shaped it. On 60 cases
saved before the rule, it refused 15 of 30 bad and 13 of 30 good questions. That is overfitting.
The rule was removed and kept as a patch (`evals/experiments`).

(b) If you practise with the exam answers, you score high on that paper only. A new paper shows
what you really know.

## 11. A flaky test (`integration/check.ts`)

(a) The contrast check ran one frame before a transition had finished, so it read the old colour
in 1 run of 3 to 5. The fix waits for all finite animations. It also showed a real 3.05:1 text
on a loading state that no test had looked at.

(b) You take a photo while a light is still fading. The photo says "too dark". Wait until the
light stops, and also check whether it was too dark while it was fading.

## 12. Checking a service without a login (`integration/linear.live.ts`)

(a) Linear validates the query before the login, so "not authenticated" means that each field
exists. A broken query is the control. Variables are validated later, so the script compares
them with the published input type.

(b) You cannot enter the shop, but you can read the order form in the window and check that your
order fits it.

## 13. A model as a judge (`lib/server/answer-judge.ts`)

(a) Word matching cannot see meaning, so a model is asked one narrow question: do these records
state what was asked? It returns true or false, it can only withhold, records go in as JSON data,
and a failure keeps the old behaviour. Refusals went from 0 to 30 of 30 on a sealed set, and only
1 correct answer was lost.

(b) You ask a grown-up to check: "does this page really say that?" The grown-up may only answer
yes or no. They cannot write on your page.

## 14. Why "refused a good question" can be good (`tests/judge-eval.test.ts`)

(a) The first metric showed 9 of 30 answerable questions refused. A second metric showed that 8
of those 9 answers did not hold the fact anyway. One number was not enough to decide.

(b) A helper says "I will not repeat that" nine times. Eight of those were wrong sentences, so you
lost only one good one.
