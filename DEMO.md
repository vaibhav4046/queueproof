# Demo: 2 minutes

All data and providers are **simulated**. Needs Node.js 22.13 or newer, pnpm and Chrome.

```bash
pnpm install --frozen-lockfile
pnpm demo:simulated
```

The first run builds the app, which takes some minutes. Do that before the demo. Check that the
demo comes up with `pnpm demo:simulated --check`.

| Time | Do | Say |
| --- | --- | --- |
| 0:00 | Open the `/owner` address. Paste the owner key. Open `/queue`. | "The queue is compiled from work evidence. The data here is simulated." |
| 0:20 | Scroll to the chart. Select a point. Open "All numbers, with source and time". | "Each number has its source and the time of the build." |
| 0:40 | Click "Mark done" on a task. | "The screen changes before the server answers." |
| 0:55 | Open `/queue` in a second tab. There, click "Reopen" and then "Mark done" on the same task. Go back to the first tab and click "Reopen". | "The first tab is stale. It shows the change at once. The server refuses with 409, and the screen rolls back." |
| 1:15 | Open `/`. Ask "Who will ship the AUTH-41 fix?" | "Each retrieval call is shown while it runs." (With the fake provider it is very fast.) |
| 1:30 | Open `/approvals`. Show the Linear card. Then `/queue`, open a task, "Send for review", team id `simulated-team`, "Save for review", "Review", approve. | "One approval creates at most one issue, with the workspace's own token." |
| 1:50 | In a terminal: `pnpm eval:carryover`. | "11 of 12 rebuild cases are right. No mark hides new evidence. The one error is a false reopen." |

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
