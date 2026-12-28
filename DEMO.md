# Demo: 2 minutes

All data and providers are **simulated**. Needs Node.js 22.13 or newer, pnpm and Chrome.

```bash
pnpm install --frozen-lockfile
pnpm demo:simulated
```

Before the demo: run the command once (the first run builds the app), then run
`pnpm scorecard` once in a second terminal. Keep its output on screen.

| Time | Do | Say |
| --- | --- | --- |
| 0:00 | Open the `/owner` address. Paste the owner key. Open `/queue`. | "This is my work list for today. The data is simulated." |
| 0:15 | Point at the first card and the list. Select a point on the chart. | "Each task has a score, and each number has a source and a time." |
| 0:30 | Click "Show the brief". Read "Do first" and "Missing information". | "One report says what to do, why, what changed and what is not known. No model writes it." |
| 0:50 | On the second task, click "Mark done". | "The screen changes before the server answers." |
| 0:55 | Open `/queue` in a second tab. There, click "Reopen" and then "Mark done" on the same task. Go back to the first tab and click "Reopen". | "The first tab is stale. The server refuses with 409, and the screen rolls back." |
| 1:10 | Open `/`. Ask "Who will ship the AUTH-41 fix?" Click citation 1. | "Each claim opens to the record it came from." |
| 1:25 | Open `/queue`, click the first card, "Send for review". Type the team id `simulated-team`, "Save for review", "Review", tick the box, "Approve and execute once". | "Nothing leaves without this approval. It runs once." |
| 1:45 | Show the scorecard. | "The done mark is right in 11 of 12 cases. On 30 new questions that it cannot answer, the search refuses none. A word rule did not fix it. That is the biggest open problem." |

To show "New evidence since you marked this done", run `pnpm test:integration`. The demo does
not rebuild the queue with new evidence on screen.

## Connect a real Linear account

This step is **not done and not tested**. It needs your Linear login.

1. Sign in to Linear as a workspace admin.
2. Open <https://linear.app/settings/api/applications/new>.
3. Enter the name `QueueProof` and your developer name.
4. Set the callback URL to `<your origin>/api/integrations/linear/callback`. For a local run,
   use `http://localhost:3000/api/integrations/linear/callback`.
5. Keep the application private. Do not enable webhooks. Save.
6. Put the client ID and the client secret in `.env.local` or in the deployment settings. Do not
   commit them:

```dotenv
LINEAR_OAUTH_CLIENT_ID=
LINEAR_OAUTH_CLIENT_SECRET=
LINEAR_OAUTH_REDIRECT_URI=http://localhost:3000/api/integrations/linear/callback
```

7. Restart the app. Sign in as the workspace owner.
8. Open `/approvals` and click "Connect Linear". Give access on Linear's screen.
9. Make a proposal with the ID of a **test** team. Approve it. Check the issue in Linear.

A queue with real evidence also needs a HydraDB account, as before this change.
