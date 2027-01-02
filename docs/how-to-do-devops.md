# How to Do DevOps

Commons runs on Vercel (project `collab-platform-web`, root directory `apps/commons`, Node 24). Production deploys from `main`, and `dev` gets a preview deployment on every push. Other branches are not deployed (`git.deploymentEnabled` in `apps/commons/vercel.json`): parallel pull requests used up the Hobby plan's daily build limit on 2026-12-31, and CI's "Production build" job already builds every pull request. A branch matching several rules deploys if any of them is `true`, so `"**": false` plus `"dev": true` and `"main": true` deploys exactly those two. To preview one branch, add it there temporarily or run `vercel deploy` from `apps/commons`.

## Setup

```bash
npx vercel login                                   # once per machine
cd apps/commons && npx vercel link --yes --project collab-platform-web
```

Linking writes `apps/commons/.vercel/` and `apps/commons/.env.local` (an expiring OIDC token for Vercel Queues); both are git-ignored.

## Read-only commands

| Question | Command |
|---|---|
| Latest deployments and their state | `npx vercel ls collab-platform-web` |
| Build output of one deployment | `npx vercel inspect <deployment-url> --logs` |
| Production errors in the last 6 hours | `npx vercel logs --since 6h --query "level:error AND environment:production"` |
| Logs for one request | `npx vercel logs --since 1h --query "requestId:<id>"` |
| JSON for scripting | add `--json` |
| Environment variable names | `npx vercel env ls` (names only; never pull or print values in shared output) |

## Signals to look for

| Event in logs | Meaning |
|---|---|
| `notification.queue.delivery_failed` | The Vercel Queue consumer threw; it retries with backoff and gives up after six deliveries. |
| `notification.enqueue.failed` | A write succeeded but its notification job was not published (best effort, no outbox). |
| `notification.operation` with `drop_non_member` | The recipient left the workspace before delivery; expected. |
| `security.alert.threshold_exceeded` | Repeated auth failures, permission denials or rate-limit hits for one user or route. |
| `security.metrics.failure` | Redis was unreachable for metrics; requests still succeed. |

## Notification delivery alert

Vercel Queues has no queue-depth API, so Commons tracks its own backlog (`server/queue/notification.backlog.ts`): every published notification job is added to the Redis sorted set `notifications:pending` with its publish time, and removed when it is delivered or given up on after the last attempt.

- `GET /api/health/notifications` returns `{ status, pending, oldestPendingSeconds }`: 200 with `ok`, or 503 when the oldest job has waited more than 5 minutes (`delayed`) or Redis cannot be read (`unknown`). It carries no user data.
- `.github/workflows/notification-health.yml` calls it every 15 minutes. A failed run is the alert: GitHub emails the owner about failed scheduled runs. Run it by hand from the Actions tab to check on demand.
- Each delivery logs `notification.queue.delivered` with `waitedMs`, the time between publish and delivery.
- When it fires: check the consumer's function logs on Vercel for `notification.queue.delivery_failed`, then the Vercel Queues dashboard for the `notification-delivery` topic. Entries older than 24 hours are dropped from the set, so a lost message stops alerting after a day.

## Daily digest email

The digest ([PRD](../apps/commons/documentation/projects/2026-11-24-daily-digest/PRD.md)) is sent by `.github/workflows/daily-digest.yml`, which runs every hour and calls `POST /api/digest/run` until it answers `done: true`. Each run takes the members whose chosen hour it is in their own time zone (Settings → Notifications → Daily digest; 06:00 UTC for anyone who never chose). The app records one `DigestDelivery` row per member and day of their own calendar, so re-running the workflow never sends twice.

| Setting | Where | Purpose |
| --- | --- | --- |
| `DIGEST_RUN_SECRET` | GitHub Actions secret **and** Vercel (Production), same value, 32+ characters | Lets the workflow start a run; without it the workflow exits with a notice and nothing is sent |
| `RESEND_API_KEY` | Vercel (Production) | Sending; without it every digest is recorded as `HELD` |
| `DIGEST_FROM` | Vercel (Production), optional | Sender, e.g. `Commons <digest@your-domain>`; defaults to Resend's test sender |
| `DIGEST_DELIVERY` | Vercel (Production), optional | `allowlist` (default) or `all` once a domain is verified in Resend |
| `DIGEST_ALLOWLIST` | Vercel (Production) | Comma-separated addresses that receive digests while `DIGEST_DELIVERY=allowlist` |

Never print these values. To check a day's run, read the workflow log (counts of sent, skipped, held and failed per call) or query `DigestDelivery` by `digestDate` and `status` through the migration workflow's database access. `HELD` rows are expected until `DIGEST_DELIVERY=all`; `FAILED` rows carry the provider's error and are retried up to three times.

Switching on for everyone: buy a domain, verify it in Resend (SPF and DKIM), set `DIGEST_FROM` to an address on it, then set `DIGEST_DELIVERY=all` and redeploy. No code change.

Decision reminders (signature depth, FR-23 and FR-27) run from the same workflow: its first step calls `POST /api/decisions/reminders` once with the same `DIGEST_RUN_SECRET`, before the digest. It writes one in-app `REVISIT_DUE` or `OUTCOME_REVIEW_DUE` notification per decision and due date (dedupe keys `revisit:<decisionId>:<yyyy-mm-dd>` and `outcome:<decisionId>:<yyyy-mm-dd>`), so re-running it is a no-op. A failed call is a warning in the log and the digest still runs; the next hour catches up.

## File uploads (Cloudflare R2)

Attachments ([PRD](../apps/commons/documentation/projects/2026-11-25-file-uploads/PRD.md)) live in a private R2 bucket. The browser uploads straight to R2 with a signed URL valid for 10 minutes; downloads go through `GET /api/files/<id>`, which checks membership and redirects to a signed URL valid for 5 minutes. Without all four R2 settings, attaching is switched off and the app behaves as before.

| Setting | Where | Purpose |
| --- | --- | --- |
| `R2_ACCOUNT_ID` | Vercel (Production) | The Cloudflare account id (R2 overview page, right-hand side) |
| `R2_ACCESS_KEY_ID`, `R2_SECRET_ACCESS_KEY` | Vercel (Production) | An R2 API token with **Object Read & Write** on this bucket only |
| `R2_BUCKET` | Vercel (Production) | The bucket name, e.g. `commons-files` |

One-time setup in Cloudflare:

1. **R2 → Create bucket**, e.g. `commons-files`, location automatic. Leave public access **off**.
2. Bucket **Settings → CORS policy**, so browsers may upload from the app:
   ```json
   [{ "AllowedOrigins": ["https://collab-platform-web.vercel.app"], "AllowedMethods": ["PUT"], "AllowedHeaders": ["content-type"], "MaxAgeSeconds": 3600 }]
   ```
3. **R2 → Manage API tokens → Create API token**: permission *Object Read & Write*, applied to this bucket only. Copy the access key id and secret into Vercel; they are shown once.
4. Redeploy.

Clean-up: `.github/workflows/files-cleanup.yml` runs at 06:30 UTC with the same `DIGEST_RUN_SECRET` and calls `POST /api/files/cleanup` until `done: true`. Deleting an attachment row (removed from its post, or its post or workspace deleted) queues its key in `DeletedFile` through a database trigger; the job deletes those objects and any upload not attached within 24 hours. A key that fails to delete stays queued for the next run.

Locally and in the end-to-end job, `FILES_LOCAL_DIR=<folder>` keeps files in a folder instead, served by `app/api/files/local` with signed, expiring URLs like R2's; it is ignored on Vercel.

Limits (`packages/validators/src/files.ts`): 10 MB per file, 10 files per post, 1 GB per workspace. R2's free plan covers 10 GB stored, 1 million writes and 10 million reads a month, with free downloads.

## Two-step sign-in

Authenticator secrets are stored encrypted (AES-256-GCM) in `User.totpSecret`. The key comes from `TOTP_ENCRYPTION_KEY` (32+ characters) or, when it is unset, is derived from `JWT_SECRET`. Rotating `JWT_SECRET` without `TOTP_ENCRYPTION_KEY` set makes every stored secret unreadable, and people with two-step on could then only sign in with a recovery code. Before rotating `JWT_SECRET`, set `TOTP_ENCRYPTION_KEY` to its current value: the derived key stays the same. Recovery codes are kept only as SHA-256 hashes; sign-in challenges live in Redis (`auth:2fa-challenge:*`, five minutes, five codes).

## Live updates (Ably)

Pages update without a refresh through Ably ([live updates TDD](../apps/commons/documentation/projects/2026-11-30-live-updates/TDD.md)). After every successful change the server publishes a notice with ids only (never content) to `ws:<workspaceId>` or `user:<userId>`; browsers subscribe with subscribe-only tokens from `live.token`, scoped to the member's workspaces, and refetch what changed.

- **Setup:** an Ably app with one API key (capabilities Publish and Subscribe, **revocable tokens on**), stored in Vercel as `ABLY_API_KEY` (Production and Preview), plus `LIVE_DRIVER=ably`. Never put the key anywhere else.
- **Without it:** with `LIVE_DRIVER` unset, nothing is published and pages behave as before live updates. Unsetting it is the back-out.
- **Local and CI:** `LIVE_DRIVER=local` publishes through Redis pub/sub and serves `/api/live/stream` (404 in any other mode).
- **Removing a member** revokes their Ably tokens at once (`POST /keys/<keyName>/revokeTokens`), so they stop receiving that workspace's notices.
- **Per-user (MAU) pricing:** the Ably account is billed by monthly active users. Browsers must use `@ably/pubsub-device` (3.0+); the classic `ably` package is refused with error 40168. Each token carries the member's `clientId`, so one member is one MAU however many tabs or devices they use. Server REST calls send `clientType=server`, which keeps them out of the count.
- **Free-tier headroom:** 500 MAUs, 6M messages, 500 concurrent connections and 500 channels a month. A team of five is 5 MAUs and about 54K messages. Check *Reports* in the Ably dashboard if usage climbs. Publishing failures are logged to Sentry (`area: live`) and never fail the change.

## Real time: scheduled work, QStash and the sweep

Scheduled messages, reminders and poll closing times ([real time TDD](../apps/commons/documentation/projects/2026-12-30-real-time/TDD.md), "Why QStash plus a 5-minute sweep") are stored in Postgres, which is the source of truth. One due runner posts them; two things call it:

- **QStash (exact time, optional).** When an item is created or edited and is due within 7 days, `server/realtime/qstash.ts` asks QStash to call `POST /api/realtime/due` at that second (deduplication id `<kind>:<id>:<dueEpoch>`, 3 retries). The route checks the `Upstash-Signature` header against both signing keys and answers 401 to anything unsigned. The body is only a kind and an id; the runner re-reads the item and ignores it if it is no longer pending or its time moved, so stale or repeated calls are harmless.
- **The sweep (backstop, always on once the secret is set).** `.github/workflows/realtime-sweep.yml` runs every 5 minutes and calls `POST /api/realtime/sweep` with `DIGEST_RUN_SECRET` until it answers `done: true` (at most 8 calls of about 45 seconds each). Each call runs everything overdue and arms items that have come within QStash's 7-day window. Claims use row locks, so every item runs once however often either path calls.

| Setting | Where | Purpose |
| --- | --- | --- |
| `QSTASH_TOKEN` | Vercel (Production), optional | Lets the app arm items in QStash; without it every item waits for the sweep |
| `QSTASH_CURRENT_SIGNING_KEY`, `QSTASH_NEXT_SIGNING_KEY` | Vercel (Production), optional | Verifies QStash's calls to `/api/realtime/due`; without them every call is refused with 401 and the sweep delivers instead |
| `QSTASH_URL` | Vercel (Production), optional | Only if the Upstash console shows a regional QStash URL other than the default |
| `NEXT_PUBLIC_APP_URL` | Vercel (Production), already set | The origin QStash calls (`<origin>/api/realtime/due`); arming is skipped without it |
| `DIGEST_RUN_SECRET` | GitHub Actions secret **and** Vercel, already set | The sweep reuses the digest secret; no new GitHub secret |

Setup: Upstash console → **QStash** (same account as Redis) → copy the token and both signing keys into Vercel (Production), then redeploy. Never print them.

- **Without QStash** (development, CI, previews, or the author has not added the keys): nothing breaks. Items are posted by the sweep, normally within 5 to 15 minutes of their time, since GitHub can start scheduled runs late. The composer still says when an item is due.
- **Free limits:** QStash's free plan allows 1,000 messages a day and delays up to 7 days. At the daily limit `arm()` logs to Sentry (`area: qstash`) and returns false; the sweep picks those items up. GitHub Actions minutes are free because the repository is public.
- **When the sweep fails:** a red `Real-time sweep` run is the alert (GitHub emails the owner). The log shows each call's HTTP code and body. A 503 means the app has no `DIGEST_RUN_SECRET`; a 401 means the two secrets differ; a 500 needs the function logs on Vercel for `/api/realtime/sweep`. Run it by hand from the Actions tab once fixed; it catches up on everything overdue. A scheduled message that can no longer be posted (author left, channel archived, discussion deleted) is marked failed with a reason and its author is notified; that is not an error.
- **Backing out:** disable the workflow in the Actions tab and remove the QStash keys; items then stay pending until it is enabled again.

## Real time: web push (VAPID)

Push notifications ([real time FRD](../apps/commons/documentation/projects/2026-12-30-real-time/FRD.md), FR-56 to FR-63) are sent by the server with `web-push`, signed with a VAPID key pair; browsers subscribe per device in Settings → Notifications → Devices and push.

| Setting | Where | Purpose |
| --- | --- | --- |
| `VAPID_PUBLIC_KEY` | Vercel (Production and Preview) | Given to browsers when they subscribe |
| `VAPID_PRIVATE_KEY` | Vercel (Production and Preview) | Signs each push; server only, never printed |
| `VAPID_SUBJECT` | Vercel (Production and Preview) | A `mailto:` or `https://` contact for push services, for example the author's contact address |

Setup: run `npx web-push generate-vapid-keys` once on your own machine, add the three values in Vercel, and redeploy. Keep the same pair afterwards: changing it invalidates every stored subscription, and people would have to turn push on again on each device.

- **Without them:** push is off. Devices and push says "Push isn't set up on this server yet", no subscription can be added, and in-app notifications, unread counts and the app badge work as before. The app stays installable (manifest and service worker need no keys).
- **What is stored:** one `PushSubscription` row per device (endpoint, keys and a label such as "Chrome on Windows"). Endpoints are capability URLs: they are never logged or exported (the account export lists device labels only) and are deleted when the device is removed, on sign-out on that device and on account erasure. A push service answering 404 or 410 deletes the row; other errors are logged to Sentry and never block the notification.
- **Content:** payloads are encrypted (RFC 8291) and carry only what the person would see in the app; with previews off they say "New message from Ada". Do not disturb and quiet hours hold pushes, and nobody is pushed while they are active in Commons.
- **Cost:** browser push services are free; nothing here has a paid tier.

## Knowledge: the sweep, page channels and the Ably budget

Pages ([knowledge TDD](../apps/commons/documentation/projects/2026-12-31-knowledge/TDD.md), "Document store", "Background work") keep their content in Postgres as a Yjs snapshot (`Page.docState`) plus an update log (`PageUpdate`). The server is the only writer; everything else (search text, backlinks, action items, versions) is derived from the document.

- **The knowledge sweep.** `.github/workflows/knowledge-sweep.yml` runs every 10 minutes and calls `POST /api/pages/sweep` with `DIGEST_RUN_SECRET` until it answers `done: true`. Each call (about 45 seconds) derives pages a push left underived, keeps the version that ends an idle editing session, purges pages trashed more than 30 days ago (attachments go through the `DeletedFile` trigger), thins old automatic versions and sends verification reminders. Every step is safe to repeat. A red `Knowledge sweep` run is the alert: a 503 means the app has no `DIGEST_RUN_SECRET`, a 401 that the two secrets differ, a 500 needs the Vercel function logs for `/api/pages/sweep`. Run it by hand from the Actions tab once fixed; it catches up. Without the sweep, editing still works, but search text and backlinks of pages nobody revisits stay behind and the trash is not emptied.
- **Page channels.** While a page is open its tab's live token also grants `doc:<pageId>` (only after the read check). Edits are pushed to `pageDoc.push`, stored, then relayed on that channel encrypted with a per-page key derived from `JWT_SECRET` (AES-GCM), so Ably only ever carries ciphertext; cursors are published by browsers on the same channel, also sealed. Rotating `JWT_SECRET` only changes keys for sessions opened afterwards. A change over 60 KB is announced without content and pulled.
- **No new settings.** Page channels reuse `ABLY_API_KEY` and `LIVE_DRIVER`; the sweep reuses `DIGEST_RUN_SECRET`; images and files use the existing R2 bucket and quota. Without Ably (development, CI) the local driver relays the same messages over Redis; with live updates off, open pages poll every 4 seconds.
- **Ably budget levers** (free plan: 6M messages, 500 concurrent connections and 500 channels a month, 200 channels at once). Each open page is one more channel for its tab (at most 3 per tab). Messages come from edit batches (every `RELAY_MS_SHARED`, 400 ms, while others are present; every `RELAY_MS_SOLO`, 2 s, alone, and solo pushes are not relayed at all) and cursors (`AWARENESS_MS`, 1 s, plus a heartbeat every `AWARENESS_HEARTBEAT_MS`, 15 s). If *Reports* in the Ably dashboard show usage climbing, in order: raise `RELAY_MS_SHARED` and `AWARENESS_MS` in `apps/commons/lib/pages/limits.ts`; then force polling by returning the `PollingTransport` from `createTransport` in `lib/pages/sync/transport.ts` (editing keeps working, others' changes arrive within about 4 seconds, cursors stop); the optional Cloudflare Durable Objects transport is the January option in the TDD's Alternatives.
- **Exports.** Any reader can download a page as Markdown or a database as CSV from the page menu (`GET /api/pages/<id>/export?format=md|csv`, 30 a minute per person). Files are built on request and never stored; someone else's private page answers 404.
- **Backing out:** disable the sweep workflow in the Actions tab; pages keep working and catch up when it is enabled again.

## Work: the GitHub App (optional) and the work sweep

Work ([work TDD](../apps/commons/documentation/projects/2027-01-01-work/TDD.md), "GitHub integration", "Background work", "Rollout") needs nothing new to run: tasks, projects, cycles, automations and ADR downloads use the existing database, Redis and Ably. Two things are optional.

**The GitHub App.** Without it, Workspace settings → GitHub says GitHub is not set up and offers no Connect, `POST /api/github/webhook` answers 503 without reading the body, and manual links to pull requests, issues and commits still work (shown as `owner/repo#12` with state Unknown). Every other work feature works the same. To switch it on (the author's go; these steps change production):

1. github.com → your profile → Settings → Developer settings → GitHub Apps → **New GitHub App**. Name: any unique name, for example "Commons by Layconnn". Homepage URL: `https://collab-platform-web.vercel.app`.
2. **Callback URL** `https://collab-platform-web.vercel.app/api/github/setup`; tick **Request user authorization (OAuth) during installation** (installers then come back to the callback URL) and leave **Expire user authorization tokens** ticked (Commons uses the token once and never stores it). If **Setup URL** is still editable, give it the same URL and tick **Redirect on update**.
3. **Webhook:** Active; URL `https://collab-platform-web.vercel.app/api/github/webhook`; secret from `openssl rand -hex 32`, kept for `GITHUB_WEBHOOK_SECRET`.
4. **Repository permissions:** Metadata Read-only; Pull requests Read and write; Issues Read and write; Contents Read and write (Read-only keeps ADR publishing off). No account or organization permissions. **Events:** Pull request, Push, Issues. Install on **Any account** (or "Only on this account" while testing alone).
5. Create it, then note the App ID, the Client ID and the slug (`https://github.com/apps/<slug>`), generate a client secret and a private key (`.pem`).
6. Add the six variables in Vercel (Production; Preview only if a preview should talk to GitHub, and the webhook still points at production), then redeploy. Never print them.

| Setting | Where | Purpose |
| --- | --- | --- |
| `GITHUB_APP_ID` | Vercel (Production), optional | The App ID (a number); signs the App's JWT |
| `GITHUB_APP_SLUG` | Vercel (Production), optional | Builds the install link behind **Connect GitHub** |
| `GITHUB_APP_CLIENT_ID`, `GITHUB_APP_CLIENT_SECRET` | Vercel (Production), optional | Proves the installer can see the installation (the H1 sign-in app's `GITHUB_CLIENT_ID` and `GITHUB_CLIENT_SECRET` stay as they are) |
| `GITHUB_APP_PRIVATE_KEY` | Vercel (Production), optional | The whole `.pem`; Vercel keeps the line breaks, `\n` escapes also work. Installation tokens are made from it per call and never stored |
| `GITHUB_WEBHOOK_SECRET` | Vercel (Production), optional | Checks `X-Hub-Signature-256` on every delivery |
| `NEXT_PUBLIC_APP_URL` | Vercel (Production), already set | Decision links in pull requests are matched against this origin |

All six or none: with any one missing the server behaves as not configured (`server/github/config.ts`). Check it with Workspace settings → GitHub → **Connect GitHub**, install on one repository, open a pull request titled with a task key, and see the link appear on the task.

- **Deliveries and redelivery.** The App's page on GitHub → **Advanced** lists recent deliveries with their response. A 2xx is accepted; 401 means the signature failed (the secret in Vercel differs from the App's); 413 a payload over 5 MB; 503 that the server has no App configuration. Pick a delivery and **Redeliver** once fixed: deliveries are de-duplicated by `X-GitHub-Delivery`, so a redelivery that already succeeded changes nothing. Delivery ids are kept 7 days.
- **What is stored.** Links keep a pull request's or issue's number, title (256 characters at most), state, branch, merge SHA and the author's GitHub login and id, and a commit's first line; never bodies, diffs or code. Authors are matched to members at read time through their GitHub sign-in, so an erased member's links keep the login and lose the name.
- **Rate limits.** The webhook makes no GitHub API call. Refresh, "Why is this here?" comments and ADR publishing use installation tokens (5,000 requests an hour per installation), far above test-team use.
- **Backing out:** remove `GITHUB_WEBHOOK_SECRET` in Vercel and redeploy; the webhook answers 503 at once and links stop updating. Existing links stay. Uninstalling the App on GitHub removes its connection from every workspace.

**The work sweep.** `.github/workflows/work-sweep.yml` runs every 10 minutes and calls `POST /api/work/sweep` with `DIGEST_RUN_SECRET` (already a repository secret and in Vercel) until it answers `done: true`. Each call (about 45 seconds) processes work events no request finished (automation runs and "Why is this here?" comments), prunes work events and rule runs older than 30 days and webhook deliveries older than 7, sends due-date notifications, runs cycles (completes the cycle that ended, rolls unfinished tasks over, starts the next one, takes the daily snapshot) and writes the "task overdue" trigger. Every step is safe to repeat. A red `Work sweep` run is the alert: 503 means the app has no `DIGEST_RUN_SECRET`, 401 that the two secrets differ, 500 needs the Vercel function logs for `/api/work/sweep`. Run it by hand from the Actions tab once fixed; it catches up, including cycles that should have ended while it was off. Without it, tasks and boards work, but due notifications, cycle changes and rules for events no request finished wait.

- **Automation pause lever.** Each workspace's rules may take at most `HOURLY_ACTIONS` actions an hour (300, in `apps/commons/lib/work/limits.ts`), and a rule that fails 5 times in a row turns itself off and tells its creator. To pause every automation at once, set `HOURLY_ACTIONS` to 0 and deploy: rules stay saved but take no actions until it is raised again. Managers can also turn any single rule off in Workspace → Automations.
- **Exports.** "Download as ADR" and "Export ADRs" are built on request and never stored; "Publish to GitHub" needs the App with Contents Read and write and opens one pull request at a time.
- **Backing out:** disable the workflow in the Actions tab; work keeps running in requests and the sweep catches up when it is enabled again.

## Intelligence: the Gemini key, quotas and the AI off switch

Intelligence ([intelligence TDD](../apps/commons/documentation/projects/2027-01-02-intelligence/TDD.md), "AI core", "Security and privacy", "Rollout") calls one model, Google's Gemini through `@ai-sdk/google`, from `server/ai/run.ts` only. Everything else it needs (the usage log, the cache, visits, checks) lives in the existing database and Redis, and the daily digest workflow already calls the run route that prepares the digest briefs and prunes AI rows. Every workspace starts with AI off; nothing calls the model until a manager turns it on in Workspace settings → Intelligence.

| Setting | Where | Purpose |
| --- | --- | --- |
| `GOOGLE_GENERATIVE_AI_API_KEY` | Vercel (Production only), optional | The Gemini API key from Google AI Studio. Without it every AI surface says "AI isn't set up on this server" and everything else works (What changed, Similar decisions, settings) |
| `AI_MODEL_ID` | Vercel (Production), optional | Another model than `gemini-flash-lite-latest` (the default in `server/ai/config.ts`), for example `gemini-flash-latest` for better answers at about a third of the request rate |
| `AI_DAILY_CAP` | Vercel (Production), optional | App-wide requests a day (UTC), default 500. `0` stops every model call |
| `AI_DATA_TERMS` | Vercel (Production), optional | `free` (default) or `paid`. Set `paid` only once billing is on for the key's Google Cloud project |
| `AI_FAKE_MODEL` | CI and local tests only | `1` answers every request with the deterministic fake model. **Never set it in Vercel**: the app refuses to start with it on Vercel Production |

- **The key.** It lives in Vercel Production only (project collab-platform-web); never in Preview, CI or the repository, and never print it. Previews therefore show "AI isn't set up on this server", which is intended and keeps the free quota for production. To rotate it: create a new key in Google AI Studio for the same project, replace the value in Vercel, redeploy, then delete the old key.
- **Check the free-tier limit once, and after any model change.** Google AI Studio → the project that owns the key → **Rate limit**: confirm the Flash-Lite model behind `gemini-flash-lite-latest` is on the free tier and note its requests per day (Google publishes about 15 a minute for Flash-Lite and 5 for Flash). If the daily figure is below 500, set `AI_DAILY_CAP` about 10 percent below it and redeploy.
- **Quotas** (`apps/commons/lib/ai/limits.ts`, `server/ai/quota.ts`). Each person: 6 requests a minute and 40 a day (their time zone); each workspace: 200 a day; the app: 12 a minute and `AI_DAILY_CAP` a day (UTC). Counters are Redis keys `ai:u:<userId>:<day>`, `ai:w:<workspaceId>:<day>` and `ai:app:<day>`, kept 48 hours; without Redis the same limits are counted from today's `AiUsage` rows. A refused request says which limit and when it resets, and answers from the cache still show. Managers see their workspace's use in Workspace settings → Intelligence (today against 200, the last days by feature, the helpful share).
- **Busy pause.** When Google answers 429 or "resource exhausted", `ai:busy` is set for its `retry-after` (60 seconds by default, 10 minutes at most) and every AI surface says AI is busy until it expires; nothing retries in a loop. Frequent busy pauses mean the free tier is too small for the traffic: lower `AI_DAILY_CAP`, or move to the paid tier (below).
- **What is logged.** One `AiUsage` row per request: feature, model, token counts, source count, outcome and latency, never a question, prompt, source text or answer. Model errors reach Sentry as `AiCallError` with a code and status only. Usage rows are kept 90 days; cached outputs expire (15 minutes for answers and drafts, 6 hours for briefs, 24 hours for checks, 48 hours for digest briefs) and are pruned by the daily digest run (`pruneAi`).
- **Turning AI off.** For one workspace: its manager turns the switch off (every cached output of the workspace is deleted in the same step). For one person: Settings → Appearance → **Show AI features**. **App-wide, at once:** set `AI_DAILY_CAP=0` in Vercel and redeploy (every request is refused as over the app's limit; deterministic parts keep working), or remove `GOOGLE_GENERATIVE_AI_API_KEY` and redeploy (every surface says AI isn't set up). Workspace switches stay as they were, so putting the value back restores AI where managers had it on. In an incident (a leaked key, unexpected spend), remove the key in Vercel, redeploy, and delete the key in Google AI Studio.
- **Moving to the paid tier.** Enable billing on the key's Google Cloud project (Google then stops using what is sent to improve its products), then set `AI_DATA_TERMS=paid` and redeploy. Every workspace with AI on pauses until a manager accepts the new terms in the same dialog, and private sources become eligible for people who can read them. Update the Privacy page's terms in the same change.
- **Check it:** in a test workspace, Workspace settings → Intelligence → **Turn on AI** (read the disclosure), ask "what did we decide about …?" on a seeded decision and open each cited source.
- **Backing out:** the `20270103_intelligence` migration is additive and every workspace starts with AI off, so removing the key (or `AI_DAILY_CAP=0`) is enough; UI rows can be reverted independently.

## Enterprise: the sealing key, the sweep, Okta, SCIM and retention

Enterprise ([enterprise TDD](../apps/commons/documentation/projects/2027-01-03-enterprise/TDD.md), "Security and privacy", "Rollout") runs on the services already in place: Neon, Redis, R2 and GitHub Actions. Nothing new has to be set for teams, permissions, guests, the audit log, the API, webhooks, imports, SSO, SCIM, exports or retention to work.

| Setting | Where | Purpose |
| --- | --- | --- |
| `SECRETS_ENCRYPTION_KEY` | Vercel (Production and Preview), optional | At least 32 random characters (`openssl rand -base64 48`). Seals SSO client secrets and webhook signing secrets (AES-256-GCM, `server/enterprise/seal.ts`). Without it the sealing key is derived from `JWT_SECRET` |
| `DIGEST_RUN_SECRET`, `APP_URL` | GitHub Actions secret and the workflow | Already set for the digest; the enterprise sweep uses the same secret |
| `OAUTH_TEST_ISSUER` | CI and local tests only | The stand-in identity provider. **Never set it in Vercel**; the app refuses it in production |

- **Changing the sealing key.** Setting `SECRETS_ENCRYPTION_KEY` for the first time, changing it, or changing `JWT_SECRET` while it is unset makes every sealed secret unreadable. Nothing is lost, but each workspace has to save its SSO client secret again (Workspace settings → Domains and SSO) and rotate the secret of each webhook endpoint. Decide on the key before the first workspace turns on SSO or webhooks, and tell owners before changing it. API and SCIM tokens are stored as hashes and are not affected.
- **The sweep.** `.github/workflows/enterprise-sweep.yml` calls `POST /api/enterprise/sweep` every 10 minutes, up to 8 times while there is more to do. In order: webhook deliveries that are due, domain checks, guest end dates, message retention, workspace and audit exports, unfinished imports, then pruning (webhook events and deliveries after 30 days, admin events after each workspace's 1 or 2 years, import items after 8 days, export rows after 30 days). If it stops, webhook retries, exports and retention wait, and nothing is lost; access is still right, because a guest's end date is checked on every request. Check the workflow's last runs first when an export stays "Preparing" or a delivery stays "Pending"; GitHub turns off schedules in a repository with no activity for 60 days.
- **Webhooks.** A delivery has 10 seconds to answer, is tried up to 6 times over about 18 hours, and an endpoint that fails for 3 days and at least 50 times in a row is turned off, with a notice to the people who manage integrations. Addresses inside private networks are refused, both when saved and when called. To help someone with a failing endpoint, read its delivery log (Workspace settings → Webhooks → the endpoint), which keeps the answer's status and first 512 characters.
- **Exports** are zip files in the private R2 bucket under `exports/<workspaceId>/`, kept 7 days and opened by links that last 15 minutes, at most 3 a day for each workspace. They count against the free 10 GB until the sweep deletes them.

### Setting up SSO with Okta

Commons speaks OpenID Connect, so the steps are the same for Microsoft Entra ID (single tenant), Google Workspace, Auth0 or Keycloak. For a free test organization, sign up for the Integrator Free plan at developer.okta.com. Only the workspace owner sees these pages.

1. **Commons, Workspace settings → Domains and SSO.** Add your email domain and create the TXT record it shows (`_commons-verify.<domain>`). Choose **Verify**; the sweep also checks it for you while the record spreads.
2. **Okta admin → Applications → Create App Integration**: OIDC, Web Application. Sign-in redirect URI: the one Commons shows (`<app URL>/api/auth/sso/callback`). Grant type: Authorization Code. Assign the people or groups who may use it.
3. **Commons, the connection:** the issuer (`https://<your Okta domain>`, no trailing path), the client ID and the client secret. Saving reads the provider's discovery document, so a wrong issuer is refused at once.
4. **Test sign-in**, as the owner. Then **Turn on SSO**: people with a verified email domain can choose **Continue with SSO** on the sign-in page, and a new person is added as a member when that is allowed.
5. **Require SSO** last, after the owner's own test. Members at your verified domains who signed in another way are signed out. The owner can still sign in with a password, so a broken provider never locks a workspace out; if the provider fails, the owner turns **Require SSO** off.

Entra's shared `common` and `organizations` issuers are refused: use the tenant's own (`https://login.microsoftonline.com/<tenant id>/v2.0`).

### SCIM provisioning

SCIM needs a verified domain and a saved connection. In Workspace settings → SCIM make a token (shown once; at most 3 active, so a new one can be tried before the old one is revoked). In Okta: the app → **Provisioning** → SCIM 2.0 with base URL `<app URL>/api/scim/v2`, unique identifier `userName`, authentication **HTTP Header** with the token; turn on Create, Update and Deactivate users, and leave groups off.

- Deactivating someone removes them from the workspace at once, ends the sessions that only that workspace allowed, and revokes what their tokens could do there. Their account and what they wrote stay. The owner can never be removed this way.
- Supported: list with `filter` (`userName`, `externalId`, `emails.value` with `eq`), get, create, replace, patch and deactivate users. Not supported: groups, bulk, `/Me` and `.search`. At most 300 requests a minute for each token.
- The audit log (area Security) shows what the directory changed, under the token's name.

### Retention cautions

- **Deleted messages cannot be restored**, other than from a Neon backup of the whole database. The owner confirms the change, everyone sees a notice, and nothing is deleted for the first 7 days; choosing **Forever** before then stops it. Export the workspace first if anyone may need the messages.
- It covers channel, direct and group messages with their files, reactions and polls. Messages a decision came from are kept, and decisions, discussions, pages and tasks are never deleted by retention.
- Shortening the audit period deletes older admin events within a day. Export the audit log first.
- **Backing out:** the `20270104_enterprise` migration is additive, and SSO, SCIM, webhooks and retention are off in every workspace until its owner turns them on. In an incident: a leaked API token is revoked by its owner or blocked by an admin (Workspace settings → API); a misused endpoint is turned off or its secret rotated; and turning the enterprise-sweep workflow off pauses deliveries, exports and retention at once.

## Public Premises: the curator

Public Premises ([TDD](../apps/commons/documentation/projects/2027-01-01-public-premises/TDD.md), "Security and privacy", "Rollout") runs on the existing database, and its first release has no scheduled job and no key. One setting says who may publish a fact or change its answer.

| Setting | Where | Purpose |
| --- | --- | --- |
| `PREMISE_CURATORS` | Vercel (Production), optional | One or more account ids, separated by commas. Read on the server only (`server/premises/curator.ts`): never give it a `NEXT_PUBLIC_` name. It is not a secret, and it opens no workspace |

Setup, by the author:

1. Turn on two-step sign-in (Settings → Security). A listed account without it is asked to turn it on and can do nothing else.
2. Copy the **Account ID** from Settings → Your account, signed in to production. It starts with `c` and has 25 characters; an email or a username is not one.
3. Add `PREMISE_CURATORS` in Vercel (Production) with that value, and redeploy.
4. Open `/premises/curate`, import the drafts, read each one with its source, and publish the facts that are no longer true. The first release refuses to publish one that is still true, because nothing checks it yet.

- **Unset, or one entry that is not an account id:** nobody is a curator. The app still starts, `/premises/curate` is a 404, and everything public works. A malformed value logs `premises.curators.malformed`.
- **With nothing published:** `/premises` says that the first facts are being checked, asks search engines not to list it, and nothing links to it. Decision forms give no notices.
- **Changing the curator:** replace the id and redeploy. What the earlier curator did stays in the history of each fact. Closing and erasing a curator's account ends their access even while the id is still listed.
- **Backing out:** switch a fact's notices off on `/premises/curate`. To freeze every answer, unset `PREMISE_CURATORS` and redeploy; published facts stay public. The `20270105_public_premises` migration is additive.

## Changing an email address

Settings → Your account → Email sends a 6-digit code to the new address through the same Resend sender as the digest (`RESEND_API_KEY`, `DIGEST_FROM`). Codes are kept in Redis as a hash for 15 minutes (`auth:email-change:<userId>`, 5 attempts). While `DIGEST_DELIVERY=allowlist`, codes and the notice to the old address only go to addresses in `DIGEST_ALLOWLIST`, and the page says so; without `RESEND_API_KEY` changing email is switched off. Switching `DIGEST_DELIVERY` to `all` once the sending domain is verified opens it to everyone.

## Closed accounts and erasure

Closing an account (Settings → Your account → Your data) sets `User.closedAt`, ends every session and starts a 30-day grace period; signing in during it clears `closedAt`. Closed accounts get no digest email.

`.github/workflows/account-erasure.yml` runs at 04:15 UTC with `DIGEST_RUN_SECRET` and calls `POST /api/accounts/erase` until `done: true`. For each account closed more than 30 days ago it keeps the `User` row (discussions, replies and decisions reference it) but replaces the email, username and name ("Former member"), clears the password, photo and authenticator secret, sets `erasedAt`, removes memberships (recorded as leaving), and deletes sessions, the security log, preferences, saved items, follows, recovery codes, notifications and digest rows. Names copied next to content (decision, review, revision, message, poll, channel and activity labels) are rewritten to "Former member", and the photo is deleted from R2. Real-time data (H3 FR-68): messages and polls stay as "Former member", poll votes stay in the counts without the voter, and scheduled messages, reminders, mentions, push subscriptions, status and the Redis presence mirror (`presence:<userId>`) are deleted. Knowledge (H4 FR-74): pages they created and their page comments stay as "Former member"; their private pages are purged with everything inside them; they are removed from version authors, page editors and action-item owners; and mentions of them in page content are rewritten to "Former member" through the document store (a system edit that is relayed to open pages, derived, folded into the page snapshot, and applied to the page's kept versions too). Work (H5 FR-80): their tasks, task comments, projects and automation rules stay as "Former member"; they are unassigned from every task (open ones with a history line by Commons) and stop leading projects; history lines read "Former member" for what they did and for them as an assignee; `@username` mentions of them in task descriptions and comments in their workspaces are rewritten to "@Former member" (open task pages refetch on `task.changed` and `task.comments`); and GitHub links keep the GitHub login but no longer name them, since the GitHub sign-in that matched them is deleted. Intelligence (H6 FR-50): every cached AI output made for them is deleted (in every workspace, including ones they had left); their visit times and AI preferences go with the memberships and preferences; `AiUsage` rows and AI ratings stay as counts with `userId` cleared, so workspace usage does not change; decisions they proposed from an AI draft keep `aiAssisted`; shared outputs (digest briefs, decision checks) stay. Leaving or being removed from a workspace already deletes their cached AI output there (FR-48). Enterprise (H7 FR-79, `server/enterprise/erase-member.ts`): their personal API tokens, SSO and SCIM identities are deleted, and team places, personal grants and guest access go with the memberships; teams, workspace tokens, endpoints, imports and exports they made keep working, made by "Former member"; admin events stay in every workspace's audit log with their name, email, IP address and device removed, also where others acted on them; webhook events that could still be sent again no longer name them. Deliveries already sent are with the receiver and cannot be recalled. Public Premises (`server/premises/erase-member.ts`): their answers to notices stay on the decisions, with the notes, as "Former member"; what they did as a curator stays as "A curator", with their id removed from events, changes and findings, and no fact, answer or date changes. An account that owns a workspace again is skipped and listed in the run's warning; transfer that workspace by hand. Erasing is idempotent.

## Production database migrations

Migrations reach production through `.github/workflows/migrate-production.yml`, never from a laptop.

- It runs when a push to `main` changes `apps/commons/prisma/migrations/**`, or by hand from the Actions tab ("Run workflow").
- The job uses the `production-migrations` GitHub environment. That environment holds the `PRODUCTION_DATABASE_URL` secret (Neon direct connection, not pooled) and requires the repository owner to approve each run.
- It prints `prisma migrate status`, applies pending migrations with `prisma migrate deploy`, then prints the status again.
- Vercel deploys `main` independently and may go live before the migration is approved. Write migrations that the currently deployed code tolerates (add first, remove in a later release), so either order is safe.
- Check a run with `gh run list --workflow migrate-production.yml` and `gh run view <id> --log`.
- Do not apply migrations to production from a local shell, and do not move the secret into Vercel's build: Preview deployments share the production database until Preview has its own Neon branch.

## Changes that need approval

Redeploying, promoting, rolling back, and adding or removing environment variables change production. Propose them; do not run them without the author's explicit go-ahead.
