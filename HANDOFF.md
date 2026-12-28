# Handoff: continue QueueProof on your own computer

Date: 2026-12-28. Written at the end of a cloud session.

## 1. Where things are

| Item | State |
| --- | --- |
| Work branch | `gap-proof-2`. CI is green. |
| `main` | `cde3a78`. The product code is the same as on `gap-proof-2`. Later commits there change documents only. |
| Live site | <https://queueproof.vercel.app> runs `cde3a78`, deployment `dpl_Es7DPKDazvD5t69pLtUqK7nojfWQ`. |
| Model check on the live site | **Off.** The three settings are not in Vercel. |
| Previous live version | `cf2520a`, deployment `dpl_2cQekKq3pZuYqwgeHVUqCeC7gB2e`. Promote it in Vercel to undo. |
| Pull request | None. |

## 2. Get the code

Your computer can have an old copy. Get the new one:

```bash
git fetch origin
```

```bash
git checkout gap-proof-2
```

```bash
git pull --ff-only origin gap-proof-2
```

```bash
pnpm install --frozen-lockfile
```

If `git pull` refuses, you have local commits or changes. Do not force. Look at them first with
`git status` and `git log origin/gap-proof-2..HEAD`.

Needs Node.js 22.13 or newer, pnpm 10.33 and Google Chrome.

## 3. Try it

All data and providers are simulated.

```bash
pnpm demo:simulated
```

Open the address that it prints, and paste the owner key. [DEMO.md](DEMO.md) is a 2-minute
script.

## 4. What is left, in order

### 4.1 Turn on the model check on the live site (optional)

1. Get a key at Google AI Studio. Use a paid key for real work data: on the free tier, Google
   can use what you send to improve its products.
2. Open the project in Vercel, then **Settings, Environment Variables**.
3. Add these three for **Production**. Turn on **Sensitive** for the key. Do not put the key in
   git, in a chat or in a file.

```
QUEUEPROOF_JUDGE_URL=https://generativelanguage.googleapis.com/v1beta/openai
QUEUEPROOF_JUDGE_MODEL=gemini-3.5-flash-lite
QUEUEPROOF_JUDGE_API_KEY=your-key
```

4. **Deployments**, the current Production one, **Redeploy**.
5. Check that <https://queueproof.vercel.app/api/health/live> still shows `cde3a78`.
6. Sign in. Ask about something that your records mention but do not answer.
   - "The answer check found that the cited records do not state what was asked": it works.
   - "The answer check did not run": the key, address or model is wrong, or a limit is used up.
   - Neither message: the settings did not load.

### 4.2 Test the live site signed in (do this even without 4.1)

Nothing signed in was tested on the live site. Sign in, open **Today**, press **Show the brief**.
This version adds three database tables, made at first use. If you see an error, roll back
(section 1) and keep the message.

### 4.3 Put the last documents on `main` (optional)

`main` still says that this branch was never deployed. The commits change documents only, so
Vercel skips the build.

```bash
git push origin origin/gap-proof-2:main
```

This must be a fast-forward. If git refuses it, stop. Do not force.

### 4.4 Connect a real Linear account

Never done. Follow [DEMO.md, "Connect a real Linear account"](DEMO.md#connect-a-real-linear-account).
The requests were compared with the real Linear API without a login:

```bash
pnpm check:linear
```

### 4.5 Housekeeping

- Delete the Vercel tokens that you made for the cloud session. They could not see the project.
- In the cloud environment settings, the key saved for `api.openai.com` is a Groq key.

## 5. Check your changes

Run one heavy command at a time. The laptop ran out of memory before.

```bash
pnpm typecheck
```

```bash
pnpm lint
```

```bash
pnpm test
```

`pnpm test` rewrites one fixture. Put it back:

```bash
git checkout -- evals/fixtures/large-pdf-facts.json
```

```bash
pnpm scorecard
```

```bash
pnpm build
```

```bash
pnpm test:integration
```

```bash
pnpm test:flow
```

Last results, on Linux: `pnpm test` 734 passed and 1 skipped (the model measurement);
`test:integration` 17 passed; `test:flow` 19 passed, with 273 screen states. `test:flow` takes
several minutes. You can leave it, the .NET tests and the libSQL run to CI: push to a
`gap-proof-` branch and read the result on GitHub.

**Not run on Windows:** all work after the first pass (`fceeb79`) ran on Linux only. Look first at
the browser tests if something fails there.

## 6. Open problems

| Problem | What is known |
| --- | --- |
| Without the model check, the app answers questions it should refuse | 2 of 12 old and 0 of 30 new questions refused. A word rule failed: [record](evals/experiments/README.md). |
| The model check refuses some good questions | 9 and 6 of 30 on the two held-out sets. 1 and 2 correct answers lost. |
| The filter for records that give orders | A keyword list. It removed 4 of 6. Approval is the protection. |
| A source that returns only part of its records | Not noticed. |
| Rare browser test failures | Two causes fixed, then 8 of 8 runs passed. That does not prove none is left. |
| `pnpm release:verify` and production benchmarks | They need public access, which is off. Scores on the site are not measured for this release. |

Real HydraDB was not used in any measurement. No screen reader was used.

## 7. Where to read more

| File | Content |
| --- | --- |
| [README.md](README.md) | The product, scores, design decisions, limits |
| [PROOF.md](PROOF.md) | Each command with its real output |
| [LEARN.md](LEARN.md) | Each part, for an engineer and for a 5-year-old |
| [AGENTS.md](AGENTS.md) | Rules for an AI agent in this repository |

## 8. Text to paste into Claude Code on your computer

```
Read AGENTS.md and HANDOFF.md in this repository. Work on branch gap-proof-2.
Do not force, do not rewrite history, do not push to main unless I say so in this chat.
Never ask me to paste a key into the chat, and never commit one.
A number counts only if a committed command prints it.
First run section 2 and section 5, one command at a time, and tell me what fails on this computer.
Then do the items of section 4 that I choose.
Explain each step like I am five, and then like I am an AI engineer.
```
