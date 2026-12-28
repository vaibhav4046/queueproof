# Demo: 2 minutes

No record in this demo is made up. Needs Node.js 22.13 or newer and pnpm.

```bash
pnpm install --frozen-lockfile
pnpm local
```

Before the demo: run `pnpm local` once (the first run builds the app). Run `pnpm eval:real`
once in a second terminal and keep its output on screen.

| Time | Do | Say |
| --- | --- | --- |
| 0:00 | Open the `/owner` address. Paste the owner key. Click "Create workspace". | "This runs on my computer. My keys stay here." |
| 0:20 | Open `/queue`. | "No source is connected, so it shows nothing. It does not invent work." |
| 0:35 | Open `/evidence`. | "HydraDB connects Slack, Gmail, Linear and GitHub, stores the records and searches them." |
| 0:55 | Show the diagram "A source that fails must not look like no work" in the README. | "A broken source is named on screen. An empty list never pretends to be a quiet day." |
| 1:15 | Show the output of `pnpm eval:real`. | "152,399 words of real text. The right paragraph is in the top 5 in 93 of 100 questions." |
| 1:35 | Point at the two "unanswerable and refused" lines. | "Without a model check it refused 7 of 150 questions that have no answer. With the check, 122. The price: it also refused 31 of 150 good questions." |

## With a HydraDB key (not followed yet)

1. Open `/evidence`. Add the HydraDB key. Connect the sources that the account can see.
2. Open `/queue`. Build the queue. Open the first task and read its proof.
3. Click "Show the brief".
4. Open `/`. Ask who owns the first task. Open citation 1 and compare it with the source.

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

A queue with real evidence also needs a HydraDB account.
