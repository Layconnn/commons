# 🐳 Docker Development Setup

This guide covers the verified Windows setup and a separate Docker PostgreSQL setup for other environments. Choose the intended database before running database commands.

## Prerequisites

### Windows (your setup)

1. **Download Docker Desktop for Windows**:
   - Visit: https://www.docker.com/products/docker-desktop
   - Click "Download for Windows"
   - Run the installer and follow the wizard
   - Restart your computer when prompted
   - Docker will start automatically

2. **Verify Installation**:
   ```bash
   docker --version
   docker-compose --version
   ```

### macOS

```bash
# Using Homebrew (recommended)
brew install docker docker-compose

# Or download Docker Desktop:
# https://www.docker.com/products/docker-desktop
```

### Linux (Ubuntu/Debian)

```bash
# Install Docker
sudo apt-get update
sudo apt-get install docker.io docker-compose

# Add user to docker group (optional, avoid sudo)
sudo usermod -aG docker $USER
newgrp docker
```

---

## Verified Windows Setup

On the current Windows machine, Next.js runs directly on Windows and connects to the existing PostgreSQL 18 service at `localhost:5433`. That database contains the Commons accounts, workspaces, memberships, and discussions. Docker Compose PostgreSQL is a different, currently empty PostgreSQL 16 database, even though Compose advertises host port 5433. Preserve the Windows database; do not switch Next.js to the empty container or run migrations or resets to resolve a notification issue.

Redis runs in Docker. `RUN_WORKER_IN_API=1` enables the development worker inside Next.js, using the same database and Redis settings as the web app. The separate Docker worker connects to Compose PostgreSQL by default and must stay stopped in this setup.

From the project root in Git Bash:

```bash
docker-compose stop postgres notification-worker
docker-compose up -d redis redis-rest
pnpm.cmd dev
```

`redis-rest` puts Upstash's REST API in front of that Redis for the rate limits (`@upstash/ratelimit`, `server/middleware/rateLimit.ts`). Without it, every rate-limited request fails with a configuration error instead of skipping the limit.

Stopping the containers does not delete their volumes. Windows PostgreSQL (`postgresql-x64-18`) must be running. Open `http://localhost:3000`; do not run plain `docker-compose up -d`, which would start the mismatched worker again. If the dev server is already running, do not start a second copy.

---

## Docker PostgreSQL Setup

### 1. Start Docker Services

The following Docker PostgreSQL steps are for environments intentionally using that database. They are **not** the startup path for the populated Windows database above. Confirm the destination before running the migration step.

From the **project root** (`my-platform/`):

```bash
docker-compose up -d postgres redis
```

This starts:

- **PostgreSQL** (host port 5433, container port 5432)
- **Redis** (port 6379)

With `RUN_WORKER_IN_API=1` in `apps/commons/.env`, the development web app starts the notification worker. Do not also start the Compose worker: two workers on one Redis queue can use different databases and claim each other's jobs.

### 2. Verify Services Are Running

```bash
docker-compose ps
```

You should see:

```
NAME                      STATUS
my-platform-postgres      Up (healthy)
my-platform-redis         Up (healthy)
```

### 3. Run Database Migrations

```bash
cd apps/commons
pnpm exec prisma migrate dev
```

This creates all database tables (including Comment, Discussion, Workspace, User, etc.) in the configured database. Do not run it against the existing Windows database just to diagnose notifications.

### 4. Start Development Server

```bash
pnpm dev
```

Navigate to `http://localhost:3000`

### Try in-app notifications

In the verified Windows setup, use the commands above: run only Docker Redis and start the web app with `pnpm.cmd dev`. Its API worker starts when the tRPC route loads and uses the same database and Redis configuration as the web app. The Windows-hosted web app reaches Docker Redis at `localhost:6379`.

In the alternative Docker PostgreSQL setup, start `postgres redis` and use the in-app worker only if the web app actually points at that Compose database.

For a separate-container worker, disable `RUN_WORKER_IN_API` and run `docker-compose up -d --build notification-worker` only after verifying that its `DATABASE_URL` targets the same development database as the web app. The Compose worker defaults to `postgres:5432` and `redis:6379` inside Docker; it does not inherit `apps/commons/.env`. Do not use this mode with the current Windows database until the worker's database connectivity has been deliberately aligned.

Register two local accounts. In a workspace owned by the first account, add the second account on the Members page by its exact username. Confirm the member appears in that workspace, then create a discussion or comment mentioning the other account's `@username`. Open the recipient's notification bell. The author does not receive a notification for their own action. In the separate-container mode, check delivery with `docker-compose logs --tail=50 notification-worker`; in API-worker mode, inspect the `pnpm dev` output.

---

## 📊 Accessing Services

### PostgreSQL

**Docker PostgreSQL CLI** (the empty Compose database on the verified Windows machine):

```bash
docker exec -it my-platform-postgres psql -U postgres
```

**Application database GUI** (Prisma Studio follows the app's database configuration):

```bash
cd apps/commons
pnpm exec prisma studio
```

### Redis

**CLI**:

```bash
docker exec -it my-platform-redis redis-cli
```

Commands:

```redis
KEYS *              # List all keys
GET key_name        # Get value
FLUSHALL            # Clear all data
```

---

## 🛑 Stopping / Cleaning Up

### Stop Services (keep data)

```bash
docker-compose stop
```

### Stop & Remove Containers (keep volumes)

```bash
docker-compose down
```

### Full Reset (delete all data)

Only for a disposable Docker database, never as a way to fix the verified Windows setup. This removes Docker volumes; it does not migrate or repair the existing Windows database.

```bash
docker-compose down -v
```

---

## 🐛 Troubleshooting

### Redis Hostname Errors

`redis` is a Docker Compose service name, resolvable by containers on the Compose network. The Windows-hosted Next.js app uses `localhost:6379` instead. For `getaddrinfo ENOTFOUND redis`, check the error timestamp before changing configuration; an old error does not mean Redis is currently unavailable. Run `docker-compose ps` and `docker-compose exec -T redis redis-cli PING` to check the current service.

### Duplicate Notification Workers

Use either `RUN_WORKER_IN_API=1` with the Next.js development server **or** the separate Compose worker, never both against the same Redis queue. In the verified Windows setup, keep the Compose worker stopped with `docker-compose stop notification-worker`. A plain `docker-compose up -d` starts it again; `docker-compose up -d redis` does not.

### Dropped Notification Jobs

`notification.operation.drop_non_member` means the worker found no membership for the job's recipient and workspace **in the worker's database**. A BullMQ `completed` event after that drop does not mean a notification row was created. If the recipient appears in the web app's Members page, compare database destinations before changing membership: the Docker worker may be reading the empty Compose database while Next.js reads Windows PostgreSQL. Do not add fake memberships or bypass authorization to make delivery succeed.

### Check Destinations Without Revealing Credentials

Run this in the same terminal used for `pnpm.cmd dev`. It prints only protocol, host, port, and database path, never the username or password:

```bash
pnpm.cmd -C apps/commons exec node -r dotenv/config -e "for (const key of ['DATABASE_URL','REDIS_URL']) { const url = new URL(process.env[key]); console.log(key, url.protocol, url.hostname, url.port, url.pathname); }"
```

Next.js inherits terminal variables and loads app environment files; an inherited value can override `apps/commons/.env`. Check `apps/commons/.env.local` if it exists. On the verified Windows machine, root `.env` files and `apps/commons/.env.local` are absent. A host and port alone may still be ambiguous when Windows PostgreSQL and Docker both advertise port 5433. Compare read-only PostgreSQL server fingerprints without displaying connection strings:

```bash
pnpm.cmd -C apps/commons exec node -r dotenv/config -e "const {Client}=require('pg');(async()=>{const c=new Client({connectionString:process.env.DATABASE_URL});try{await c.connect();console.log((await c.query('SELECT current_database(), system_identifier FROM pg_control_system()')).rows[0])}finally{await c.end()}})()"
docker-compose exec -T postgres psql -U postgres -d postgres -At -c 'SELECT current_database(), system_identifier FROM pg_control_system();'
```

Different system identifiers mean different PostgreSQL servers. `netstat -ano | findstr :5433` can help identify which Windows process owns the host port. Do not paste full connection strings into logs or support requests.

### Port Already In Use

If you get a host port conflict on 5433:

On the verified Windows machine, the populated Windows PostgreSQL service intentionally owns this port. Keep it running and use the Windows setup above. The commands below are for diagnosing a Docker PostgreSQL setup elsewhere.

```bash
# Find process using host port 5433
lsof -i :5433

# Or for Windows:
netstat -ano | findstr :5433

# Stop Compose services only if you intend to stop the Docker setup
docker-compose down
```

### Database Connection Refused

For the verified Windows setup, check that the `postgresql-x64-18` Windows service is running and Redis is healthy. The Compose PostgreSQL status does not describe the database used by Next.js on that machine.

For a Docker PostgreSQL setup, make sure services are healthy:

```bash
docker-compose ps
# Status should be "Up (healthy)"

# If not healthy, check logs
docker-compose logs postgres
docker-compose logs redis
```

### Prisma Migration Fails

These commands apply only to an environment intentionally using Docker PostgreSQL. Do not run migrations as a notification troubleshooting step against the populated Windows database.

```bash
# Make sure PostgreSQL is running
docker-compose up -d postgres

# Wait a few seconds for it to start
sleep 5

# Then try migration again
cd apps/commons
pnpm exec prisma migrate dev
```

### Out of Disk Space

If Docker is using lots of space:

```bash
# Clean up unused images/containers
docker system prune -a

# This will ask for confirmation
```

---

## 📝 Environment Variables

Example variables for a Docker PostgreSQL environment:

```bash
DATABASE_URL="postgresql://postgres:postgres@localhost:5433/postgres"
REDIS_URL="redis://localhost:6379"
UPSTASH_REDIS_REST_URL="http://localhost:8079"
UPSTASH_REDIS_REST_TOKEN="local-upstash-token"
```

In production, the two Upstash variables are the REST URL and token of the same Upstash database as `REDIS_URL` (Upstash console → the database → REST API), set in Vercel for Production and Preview.

On the verified Windows machine, `localhost:5433` reaches the populated Windows PostgreSQL service, not the empty Compose database. Use the read-only identity checks above rather than assuming the URL identifies the container.

For a Docker PostgreSQL environment, if you need to change:

- Database name: edit `docker-compose.yml` (`POSTGRES_DB`)
- Credentials: edit `docker-compose.yml` (`POSTGRES_USER`, `POSTGRES_PASSWORD`)

---

## 🔄 Resetting Everything

Full reset (fresh slate):

**Docker PostgreSQL setup only.** This deletes Docker volumes and is not part of the verified Windows workflow. Never use it to troubleshoot the existing Commons database.

```bash
# Stop and remove everything
docker-compose down -v

# Start fresh (the API worker handles notifications in development)
docker-compose up -d postgres redis

# Run migrations
cd apps/commons
pnpm exec prisma migrate dev

# Restart dev server
pnpm dev
```

---

## 📚 Next Steps

Once Docker is running:

For the verified Windows setup, start only Redis and use the existing Windows database. The migration step below is for a new, intentionally selected Docker PostgreSQL database only.

1. ✅ Verify services are healthy: `docker-compose ps`
2. ✅ Run migrations: `pnpm -C apps/commons exec prisma migrate dev`
3. ✅ Start dev server: `pnpm dev`
4. ✅ Check Prisma Studio: `pnpm -C apps/commons exec prisma studio`

---

**Stuck?** Check the logs:

```bash
# All services
docker-compose logs

# Specific service
docker-compose logs postgres
docker-compose logs redis
```

---

## Continuous Integration

GitHub Actions (`.github/workflows/ci.yml`) runs on every pull request and on pushes to `dev` and `main`. Every job starts at once, and the slow suites are split into shards that run side by side, each with its own PostgreSQL and Redis, so a run takes about as long as its slowest shard:

| Job | What it checks |
| --- | --- |
| Lint, types and schema | ESLint and TypeScript for `apps/commons` and `packages/validators`; `prisma validate`; migrations applied to a clean database must match `schema.prisma` exactly |
| Backend shards | Every `test:*` suite in `apps/commons/package.json` belongs to exactly one shard; lists the shards for the next job |
| Backend tests (core-1 … horizons-4) | One job per shard in `apps/commons/scripts/ci-backend.mjs`: auth and security suites with fakes, and every real-database suite. A shard runs its suites one after another and reports every failing suite, not just the first |
| Frontend tests | All Vitest component tests |
| Production build | `next build`, with the Next.js build cache restored between runs |
| Notification worker image | The worker Docker image, with its layers cached between runs |
| End-to-end tests (1/6 … 6/6) | Playwright splits the spec files between six shards |
| Dependency audit and secret scan | Fails on critical advisories in production dependencies; scans history for committed secrets with gitleaks (`.gitleaks.toml`) |
| CI result | Passes only when every job above passed |

**Adding a backend suite:** add its `test:*` script to `apps/commons/package.json` and to the shard with the least total time in `SHARDS` in `apps/commons/scripts/ci-backend.mjs` (the only place: the CI matrix reads it). `node apps/commons/scripts/ci-backend.mjs --check` fails CI when a suite is in no shard. When a shard passes about 3 minutes, add a new one.

**Adding an end-to-end spec:** nothing to do; Playwright spreads spec files over the shards. Keep each spec independent of the others, since every shard starts from an empty database.

Dependabot (`.github/dependabot.yml`) opens weekly update pull requests against `dev`.

Run the decision suites locally against a separate, disposable database whose name ends in `_decision_test`:

```bash
createdb -h localhost -p 5433 -U postgres my_platform_decision_test
DATABASE_URL=postgresql://postgres:postgres@localhost:5433/my_platform_decision_test pnpm -C apps/commons exec prisma migrate deploy
export DECISION_TEST_DATABASE_URL=postgresql://postgres:postgres@localhost:5433/my_platform_decision_test
pnpm -C apps/commons run test:decision-db
pnpm -C apps/commons run test:decision-api
```

### End-to-end smoke tests

`apps/commons/e2e/` holds Playwright tests that drive a production build in Chromium: the landing page, the sign-in redirect, and one journey from registration through a workspace, a discussion and a decision proposal to sign-out. CI runs them in the six "End-to-end tests" shards and uploads each failing shard's report.

Run them locally against a separate database and Redis index so development data is untouched:

```bash
export DATABASE_URL=postgresql://postgres:postgres@localhost:5433/my_platform_e2e
export REDIS_URL=redis://localhost:6379/1
export JWT_SECRET=e2e-local-jwt-secret-123456
pnpm -C apps/commons exec prisma migrate deploy      # once the database exists
pnpm -C apps/commons exec playwright install chromium # first time only
pnpm -C apps/commons run build
pnpm -C apps/commons run test:e2e
```

Each run registers a new, uniquely named user, so tests never depend on existing data.

Google and GitHub sign-in (`e2e/oauth.spec.ts`) runs against a stand-in provider, `e2e/helpers/oauth-provider.mjs`, which Playwright starts on port 3199 (`OAUTH_STANDIN_PORT`). Playwright also starts the app with `OAUTH_TEST_ISSUER` pointing at it and test-only client ids, so no real Google or GitHub account is used. Tests choose who signs in next with `POST /next`. The app refuses `OAUTH_TEST_ISSUER` in production.

A workspace's single sign-on (`e2e/enterprise/sso.spec.ts`, `server/api/sso.integration.test.mjs`) uses the same process as its OpenID Connect issuer, at `/sso` (discovery, keys, authorize, token, userinfo, RS256). `POST /next` with `provider: "sso"` chooses the identity and can break an answer on purpose (`claims`, `badSignature`, `emailFromUserInfo`). Domain checks are never sent to real DNS in tests: the integration suite injects a resolver with `setTxtResolverForTests`.

### Testing GitHub locally

Nothing about work needs GitHub to run: without the six `GITHUB_APP_*` and `GITHUB_WEBHOOK_SECRET` variables, GitHub settings say GitHub is not set up and manual links still work. The automated suites never call GitHub either: real-database suites set a fake client with `setGitHubClientForTests` (`server/github/fake-client.ts`) and a test webhook secret inside the test process, and Playwright posts signed deliveries itself (`e2e/helpers/github.ts`, `deliverWebhook`).

To try the real thing on your machine, make a **second** GitHub App for development, never the production one (its webhook would point at your laptop):

1. Start a tunnel to the dev server, for example `cloudflared tunnel --url http://localhost:3000` (free, no account needed) or `ngrok http 3000`, and note the https URL it prints.
2. Create a GitHub App as in `docs/how-to-do-devops.md` ("Work: the GitHub App"), with the tunnel URL in place of the production origin: callback `<tunnel>/api/github/setup`, webhook `<tunnel>/api/github/webhook`, a webhook secret of your own, and "Only on this account".
3. Put its six values in `apps/commons/.env.local` (never commit it) and set `NEXT_PUBLIC_APP_URL` to the tunnel URL, so decision links in pull requests match. Restart `pnpm dev`.
4. Install it on a scratch repository from Workspace settings → GitHub → **Connect GitHub**, open a pull request titled with a task key, and watch the link arrive. The App's **Advanced** tab shows each delivery and can redeliver it.

The tunnel URL changes each time with the free options; update the App's URLs and `NEXT_PUBLIC_APP_URL` when it does.

### Running AI locally

Nothing needs a Gemini key to run. Without `GOOGLE_GENERATIVE_AI_API_KEY`, every AI surface says "AI isn't set up on this server" and the rest of Intelligence works: What changed, Similar decisions, the settings and the usage panel. The automated suites never call Google: real-database suites install the fake model with `setModelForTests(fakeModel())` (`server/ai/fake-model.ts`), and Playwright starts the app with `AI_FAKE_MODEL=1`. Never call the real model in a test.

Two ways to see AI answers on your machine:

1. **The fake model (no account).** Put `AI_FAKE_MODEL=1` in `apps/commons/.env.local` and restart `pnpm dev`. It answers every feature instantly from the sources it was given, citing the first one or two, so the whole flow (citations, cards, drafts, checks, briefs) can be clicked through. Marker words in a question, draft or decision force an outcome: `__ai_not_found__`, `__ai_invalid__`, `__ai_busy__` (a 429 that starts the busy pause), `__ai_slow__` (a timeout), `__ai_uncited__`, and for checks `__ai_duplicate__`, `__ai_contradicts__` and `__ai_unrelated__`.
2. **A personal key (real answers).** Create a free key in [Google AI Studio](https://aistudio.google.com/apikey) in a project of your own, never the production key, and put it in `apps/commons/.env.local` as `GOOGLE_GENERATIVE_AI_API_KEY` (never commit it, never paste it into an issue or a log). Remove `AI_FAKE_MODEL`, restart, and turn AI on in a test workspace under Workspace settings → Intelligence. On the free tier Google may use what you send, so use made-up content. `AI_MODEL_ID` and `AI_DAILY_CAP` work as in production (`docs/how-to-do-devops.md`, "Intelligence").

Quotas count in your local Redis (`ai:u:*`, `ai:w:*`, `ai:app:*`) and the busy pause is `ai:busy`; delete those keys to start the day over.

### Testing single sign-on, webhooks and the API locally

None of the automated suites calls a real identity provider or an outside address; keep it that way in new tests.

- **Single sign-on.** The stand-in issuer above also works by hand: start it with `OAUTH_STANDIN_PORT=3199 node e2e/helpers/oauth-provider.mjs` from `apps/commons`, set `OAUTH_TEST_ISSUER=http://localhost:3199` in `apps/commons/.env.local` and restart `pnpm dev`. The connection's issuer is `http://localhost:3199/sso`. A domain still needs a TXT record to verify; on your machine set `verifiedAt` on its `WorkspaceDomain` row instead.
- **Webhooks.** Commons refuses to call private addresses, `localhost` included, so a receiver on your machine needs a tunnel (`cloudflared tunnel --url http://localhost:4000`) and the tunnel's https address as the endpoint. Check signatures with the example on `/developers`. Retries come from the sweep, which nothing calls locally: send a `POST` to `http://localhost:3000/api/enterprise/sweep` with your local `DIGEST_RUN_SECRET` as the bearer token. In the real-database suites, `server/api/webhooks.integration.test.mjs` starts a receiver inside the test process and lets that one origin through with `allowTestOrigin` and `setResolverForTests` (`server/enterprise/net.ts`); the first throws in production.
- **The API.** Make a token under Settings → API tokens (personal, can write) or Workspace settings → API (read only), then request `http://localhost:3000/api/v1/workspaces` with it as the bearer token in the `Authorization` header. The full description is at `/api/v1/openapi.json` and on `/developers`. SCIM answers at `/api/scim/v2` with a token from Workspace settings → SCIM. Rate limits count in your local Redis.

### Guests and membership reads

Since H7 a `WorkspaceMember` row can be a **guest**, who may open only what was shared with them. A plain `workspaceMember.findUnique` is therefore not an access check. `server/enterprise/membership.scan.test.mjs` reads every file under `server/` and fails when `workspaceMember` is read without saying which people it means. See `docs/how-to-add-an-entity.md`, "Service", for the two ways to satisfy it.

---

## Notification Delivery

Notification jobs go through one of two queues, chosen by `server/queue/notification.queue.ts`:

| Where | Queue | Who delivers |
| --- | --- | --- |
| Vercel (`VERCEL` is set) | Vercel Queues topic `notification-delivery` | `app/api/queues/notifications/route.ts`, registered in `apps/commons/vercel.json`; only Vercel's queue service can invoke it |
| Everywhere else | BullMQ on Redis | The in-API worker (`RUN_WORKER_IN_API=1`, development only) or the separate worker (`Dockerfile.worker`) |

A request publishes **one fan-out job per event** (discussion created, comment created, mentions added by an edit), never one job per member, so a write takes the same time in a 2-member and a 500-member workspace. The consumer plans the recipients from current membership and writes all notifications in one `createMany` that skips existing dedupe keys, so a retried job never duplicates. Jobs named `deliver` (the older per-recipient shape) are still processed.

Set `NOTIFICATION_QUEUE_DRIVER=vercel` or `bullmq` to override the choice. Both paths call `deliverNotification` in `server/queue/notification.processor.ts`, which upserts by `dedupeKey`, so a message delivered twice still creates one notification. Vercel retries a failed delivery with backoff and gives up after 6 attempts, logging `notification.queue.delivery_failed`.

To publish to Vercel Queues from a local machine, link the project (`vercel link`) and pull credentials (`vercel env pull`); the token they write expires and must be pulled again.
