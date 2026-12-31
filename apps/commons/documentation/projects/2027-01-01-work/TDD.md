# TDD: Work (Horizon 5)

Status: approved for build 2026-12-31 (decisions taken under the author's delegation). Issues are created per Delivery plan row.

## Context

- [PRD](./PRD.md) and [FRD](./FRD.md), approved for build 2026-12-31. Deadline: H5 is built on 2 January 2027 by about eleven agents in parallel. The design is shaped for that: **row 1 lands every schema change, validator, the work-event outbox, numbering, the delivery calculation, stub routers with final inputs, cross-row stubs, live kinds and rules, and the marked slot lists in shared files**; rows 2 to 10 each own separate files and can be built at the same time; row 11 closes with export, erasure and the landing pages.
- **Depends on H4 row 1** (`20270101_knowledge`): `PageTask`, `server/pages/doc-store.ts` (`editPageDoc`), `server/pages/doc-edit.ts` (`setBlockAttrs`), `server/pages/derive.ts`, `lib/pages/schema/*` (the task item node), `lib/pages/order.ts` and the `fractional-indexing` package, and the `g` notice field. H5 row 1 starts from a `dev` that contains it. H5 row 4's buttons inside H4's meeting panel and My action items wait for H4 row 11 (they are one slot line each; the server side does not wait). H3 (merged) provides `s: "p"` notices, channels and system messages, `server/realtime/qstash.ts`, and the sweep pattern.
- **Code involved:**
  - `prisma/schema.prisma`: `Workspace`, `WorkspaceMember`, `Decision` (`followUp` column for GENERAL follow-ups; `templateFields` JSON for other types; `ownerId`, `decidedAt`, `supersededAt`, `type`, `optionsMatrix`, `confidence`, `reversibility`; H2 `DecisionAssumption`, `DecisionDissent`, `DecisionLink`, `DecisionSupersession`, `DecisionOutcome`; H3 `sourceMessageId`, `sourceConversationId`, `sourcePollId`; H4 `sourcePageId`, `sourcePageBlockId`), `DecisionReview`, `Notification` (`dedupeKey`, `metadata`), `NotificationType`, `ActivityEvent`, `ActivityKind`, `ActivitySubjectType`, `SavedView` with `SavedViewPage`, `OAuthAccount` (`provider` GITHUB, `providerUserId` = GitHub user id), `UserPreference` (`timeZone`), `Conversation` and `Message` (H3), `PageTask` (H4).
  - Decisions: `server/services/decision.service.ts` (`create`, `finalize`, `supersede`, `softDelete`, `listByWorkspace`), `decision.sources.ts` (`ResolvedDecisionSource`, private source titles), `decision-record.ts` (`lockDecision`, `requireMutationMember`, `actorLabel`), `follow-through.service.ts` (outcome reviews), `decision-insights.service.ts` (`DECISION_HEALTH`, `health`, `healthForHome`, `timeline`), `decision-graph.service.ts`; `packages/validators/src/decision.ts` (`DECISION_HEALTH_FILTERS`), `decision-templates.ts` (`DECISION_TEMPLATES`, `COLUMN_TEMPLATE_KEYS`); `lib/decision-templates.ts` (`templateValues`); `lib/decision-filters.ts`.
  - Live updates: `packages/validators/src/live.ts` (`LIVE_KINDS`, `liveNoticeSchema`, `channelsFor`), `server/live/publish.ts` (`emitLive`, `withLiveChanges`), `server/live/fromActivity.ts`, `server/live/personal.ts` (`emitPersonalChange`), `lib/live/rules.ts` (`LIVE_RULES`, shared target lists `decision`, `pulse`, `workspace`), `components/live/LiveProvider.tsx`.
  - Services: `activity.service.ts` (`recordActivity`, `memberLabel`), `notification.service.ts` (`NotificationEvent`, `planNotificationDeliveries`, `DirectNotificationType`), `notification.preferences.ts` (`ABOUT_YOU`), `home.service.ts` (`NeedKind`, `NeedItem`, `rankNeeds`, `needsYou` sources, the H3 slot list), `search.service.ts` (`buildTsQuery`, the `UNION ALL` of typed branches), `saved-view.service.ts`, `account.service.ts` (`exportData`, `eraseClosedAccounts`, `FORMER_MEMBER`), `workspace.service.ts` (`removeMember`, `leave`, H3's `afterMemberLeft`, H4's `pagesAfterMemberLeft`), `workspace.access.ts`, `workspace.permissions.ts` (`WORKSPACE_ACTIONS`, `canManageDecisions`), `message.service.ts` (H3 system messages), `server/utils/mentions.ts`, `server/utils/scheduler-auth.ts` (`isScheduler`, `schedulerConfigured`), `server/middleware/rateLimit.ts` (`createRateLimitGuard`), routers in `server/api/routers/*.router.ts` with the local `limited()` helper, joined in `server/api/root.ts`.
  - GitHub today: `server/auth/providers.ts` (H1 sign-in OAuth app, `GITHUB_CLIENT_ID`, `GITHUB_CLIENT_SECRET`, identity scopes only, `githubGet` with `fetch`), `server/services/oauth.service.ts`, `connections.service.ts`. H5 does not change them; it reads `OAuthAccount` to match GitHub authors to members.
  - Client: `components/workspace/WorkspaceNavigation.tsx` (H2, H3 and H4 slot lists), `components/workspace/WorkspaceSettings.tsx`, `components/common/MentionTextarea.tsx`, `MarkdownField.tsx`, `Markdown.tsx`, `UserAvatar.tsx`, the decision record `app/(workspace)/workspace/[workspaceId]/decisions/[decisionId]/page.tsx` (H2 and H3 slot lists), `components/decision/*` (list rows, `DecisionSource.tsx`, `OutcomeReview.tsx`), `components/home/HomePage.tsx`, `components/command/CommandPalette.tsx` and `commandItems.ts`, `components/search/SearchPage.tsx`, `components/activity/RecentActivity.tsx`, `components/conversation/MessageItem.tsx` and `components/comment/CommentList.tsx` (H3 menu slots), H4's `components/pages/meeting/MeetingPanel.tsx` and `app/(workspace)/action-items/page.tsx`.
  - Scheduling: `.github/workflows/realtime-sweep.yml` and H4's `knowledge-sweep.yml` call secret-protected routes with `DIGEST_RUN_SECRET`; the repository is public, so GitHub Actions minutes are free.
  - Environment: `server/env.ts` (`JWT_SECRET`, `NEXT_PUBLIC_APP_URL`, `DIGEST_RUN_SECRET`, `LIVE_DRIVER`, `ABLY_API_KEY`, the H1 GitHub sign-in pair, H3's QStash and VAPID variables).
- **Facts the design rests on:**
  - Live notices carry ids, never content; tabs refetch through checked queries. Every activity event becomes a live notice automatically; other changes call `emitLive` themselves.
  - Vercel Functions are short-lived; `after()` from `next/server` runs work after the response within the same invocation's time limit.
  - GitHub gives a webhook 10 seconds to answer and redelivers on request; deliveries carry a unique `X-GitHub-Delivery` id and an `X-Hub-Signature-256` HMAC of the raw body.
  - A GitHub App authenticates as itself with a JWT signed by its private key (RS256, at most 10 minutes) and exchanges it for an installation token (1 hour) per installation; neither needs storing.
  - CI has no GitHub: the GitHub client is behind an interface with a fake for tests, and webhook tests sign payloads with a test secret.

## Design overview

H5 adds four records, **task**, **project**, **cycle** and **rule**, plus GitHub links, and builds every feature through the existing patterns (service + router + validators + live notice + rule):

- **Tasks** (`Task`) belong to a workspace, have a workspace number (key = prefix + number), a status, a fractional `position` for manual order, and optional `decisionId`, `projectId` and `cycleId`. History is a `TaskEvent` per change; comments are `TaskComment`.
- **Delivery** is computed from tasks: `recomputeDelivery(tx, decisionId)` (row 1, complete) runs in every transaction that changes a task's status or decision, and sets or clears `Decision.deliveredAt`. Lists compute chips with one grouped count.
- **Work events** (`WorkEvent`) are an outbox: any change a rule can react to writes one in its transaction. After commit, `processWorkEvents(workspaceId)` runs in `after()`; the 10-minute work sweep processes leftovers. Handlers registered in a slot list (automations, pull request comments) consume them.
- **GitHub** is a GitHub App: a setup route connects an installation to a workspace; a webhook route verifies, de-duplicates and turns events into `GitHubLink` changes and work events; a small client (`server/github/client.ts`) signs the App JWT with `node:crypto`, gets installation tokens and calls a handful of REST endpoints with `fetch`.
- **Cycles** are rows created, started and completed by the work sweep, with daily `CycleSnapshot` rows and a frozen `report` JSON at completion.
- **Automations** are rows of validated JSON (trigger, conditions, actions) evaluated by a pure engine against loaded state; actions call the same services members use, with a system actor.
- **ADRs** are rendered by a pure function from a loaded decision; the zip uses `fflate`; publishing uses the Git Data API in one commit.
- **Commons' edge:** `Task.decisionId`, `Decision.deliveredAt`, decision throughput in cycle reports, and "Why is this here?" from GitHub back to the decision.

### Why an outbox in Postgres, not QStash or a queue

| Option | Cost | Fit | Verdict |
| --- | --- | --- | --- |
| **`WorkEvent` outbox + `after()` + 10-minute sweep** | $0; no new service | Event written atomically with the change (never lost, never phantom); rules run seconds after the change; the sweep retries | **Chosen** |
| QStash per event | Free plan's daily message limit is shared with H3 reminders | Exact delivery and retries, but an HTTP round trip per event and quota pressure | Rejected; QStash stays for timed H3 items |
| Run rules inline in the request | $0 | Slows every task change, and a failing rule would fail the member's change | Rejected |
| Vercel Queues or BullMQ worker | Queues: beta pricing; worker: needs an always-on host | Good | Rejected for $0 |

### Why a GitHub App

See the PRD table. Technically: the App gives one webhook endpoint for all installations, a per-installation token with only the permissions chosen (Metadata read, Pull requests read and write, Issues read and write, Contents read and write), and no user tokens stored. The H1 OAuth app is unchanged. The install flow uses GitHub's "Request user authorization (OAuth) during installation" so Commons can prove the installer can access the installation (protects against a forged `installation_id`).

## Data model

One additive migration, `20270102_work`:

```prisma
enum TaskStatus { BACKLOG TODO IN_PROGRESS IN_REVIEW DONE CANCELED }
enum TaskPriority { NONE URGENT HIGH MEDIUM LOW }
enum TaskSourceKind { FOLLOW_UP ACTION_ITEM MESSAGE COMMENT }
enum ProjectStatus { PLANNED ACTIVE PAUSED COMPLETED CANCELED }
enum GitHubLinkKind { PULL_REQUEST ISSUE COMMIT }
enum GitHubLinkState { OPEN DRAFT MERGED CLOSED UNKNOWN }
enum GitHubLinkOrigin { WEBHOOK MANUAL }
enum WorkEventKind {
  TASK_CREATED TASK_STATUS_CHANGED TASK_ASSIGNED TASK_OVERDUE
  DECISION_FINALIZED DECISION_DELIVERED DECISION_SUPERSEDED
  PR_OPENED PR_READY PR_MERGED PR_CLOSED
  CYCLE_ENDED
  LINKS_CHANGED      // internal: a pull request's links changed (why comments); not a rule trigger
}
enum AutomationRunOutcome { DONE SKIPPED FAILED }

// NotificationType gains TASK_ASSIGNED, TASK_MENTION, TASK_COMMENT, TASK_DUE, DECISION_DELIVERED, AUTOMATION_NOTIFY.
// ActivityKind gains TASK_CREATED, TASK_COMPLETED, TASK_DELETED, PROJECT_CREATED, PROJECT_UPDATED,
//   CYCLE_STARTED, CYCLE_COMPLETED, DECISION_DELIVERED, GITHUB_CONNECTED, GITHUB_DISCONNECTED,
//   AUTOMATION_CREATED, AUTOMATION_DISABLED.
// ActivitySubjectType gains TASK, PROJECT, CYCLE, INTEGRATION, AUTOMATION.
// SavedViewPage gains TASKS.

model Workspace {
  // ...existing fields
  taskPrefix        String?   // set on first task (FR-2)
  taskPrefixAliases String[]  @default([])
  taskCounter       Int       @default(0)
  decisionCounter   Int       @default(0)   // backfilled (FR-71)
  cyclesEnabled     Boolean   @default(false)
  cycleWeeks        Int       @default(2)   // 1 to 4
  cycleStartDay     Int       @default(1)   // ISO weekday, 1 = Monday
  cycleTimeZone     String?
  cycleRollover     Boolean   @default(true)
  tasks             Task[]
  projects          Project[]
  cycles            Cycle[]
  githubConnections GitHubConnection[]
  automations       Automation[]
}

model Decision {
  // ...existing, H2, H3 and H4 fields
  number      Int?        // backfilled; NOT NULL enforced by a CHECK after backfill (see SQL)
  deliveredAt DateTime?
  tasks       Task[]
  projects    ProjectDecision[]
  githubLinks GitHubLink[]
  @@unique([workspaceId, number])
  @@index([workspaceId, deliveredAt])
}

model UserPreference {
  // ...existing and H3 fields
  dismissedKeys String[] @default([])   // "followups:<decisionId>" (FR-20)
}

model PageTask {            // H4
  // ...existing fields
  taskId String? @unique    // converted (FR-26); mirrored as the taskItem's taskId attribute
}

model Notification {
  // ...existing, H3 and H4 fields
  taskId String?
  task   Task?   @relation(fields: [taskId], references: [id], onDelete: SetNull)
  @@index([recipientUserId, taskId, readAt])
}

model Task {
  id              String         @id @default(cuid())
  workspaceId     String
  number          Int
  title           String         // 1 to 200
  description     String         @default("")  // Markdown, up to 20,000
  status          TaskStatus     @default(TODO)
  priority        TaskPriority   @default(NONE)
  estimate        Int?           // 1, 2, 3, 5, 8
  position        String         // fractional key, workspace-wide (FR-37)
  assigneeId      String?
  createdById     String?
  createdByLabel  String
  createdByRuleId String?        // created by an automation
  dueOn           DateTime?      // 00:00 UTC of the day
  dueNotifiedFor  DateTime?      // the dueOn a TASK_DUE was sent for
  overdueEventFor DateTime?      // the dueOn a TASK_OVERDUE work event was written for
  decisionId      String?
  projectId       String?
  cycleId         String?
  // Source (FR-19, FR-26, FR-28)
  sourceKind      TaskSourceKind?
  sourceQuote     String?        // up to 300
  sourcePageId    String?
  sourcePageBlockId String?
  sourceMessageId String?
  sourceConversationId String?
  sourceCommentId String?
  idempotencyKey  String?        @unique   // follow-up creation and conversions
  startedAt       DateTime?
  completedAt     DateTime?
  canceledAt      DateTime?
  addedToCycleAt  DateTime?
  createdAt       DateTime       @default(now())
  updatedAt       DateTime       @updatedAt
  workspace       Workspace      @relation(fields: [workspaceId], references: [id], onDelete: Cascade)
  assignee        User?          @relation("TaskAssignee", fields: [assigneeId], references: [id], onDelete: SetNull)
  createdBy       User?          @relation("TaskCreator", fields: [createdById], references: [id], onDelete: SetNull)
  decision        Decision?      @relation(fields: [decisionId], references: [id], onDelete: SetNull)
  project         Project?       @relation(fields: [projectId], references: [id], onDelete: SetNull)
  cycle           Cycle?         @relation(fields: [cycleId], references: [id], onDelete: SetNull)
  comments        TaskComment[]
  events          TaskEvent[]
  githubLinks     GitHubLink[]
  notifications   Notification[]
  searchVector    Unsupported("tsvector")? @default(dbgenerated())
  @@unique([workspaceId, number])
  @@unique([workspaceId, id])
  @@index([workspaceId, status, position])
  @@index([assigneeId, status, dueOn])
  @@index([decisionId, status])
  @@index([projectId, status])
  @@index([cycleId, status])
  @@index([sourcePageId, sourcePageBlockId])
  @@index([searchVector], type: Gin)
}

model TaskComment {
  id          String    @id @default(cuid())
  workspaceId String
  taskId      String
  authorId    String?
  authorLabel String
  authorRuleId String?   // comment added by a rule
  body        String    // 1 to 4,000 Markdown; "" once deleted
  editedAt    DateTime?
  deletedAt   DateTime?
  createdAt   DateTime  @default(now())
  task        Task      @relation(fields: [taskId], references: [id], onDelete: Cascade)
  author      User?     @relation("TaskCommentAuthor", fields: [authorId], references: [id], onDelete: SetNull)
  @@index([taskId, createdAt])
  @@index([authorId])
}

model TaskEvent {
  id          String   @id @default(cuid())
  workspaceId String
  taskId      String
  actorId     String?
  actorLabel  String   // member label, "Commons automation · <rule>", "GitHub" or "Commons"
  ruleId      String?
  // created | title | description | status | priority | assignee | due | estimate | decision
  // | project | cycle | carried_over | link_added | link_removed | link_state | unassigned_left
  field       String
  fromValue   Json?
  toValue     Json?
  createdAt   DateTime @default(now())
  task        Task     @relation(fields: [taskId], references: [id], onDelete: Cascade)
  @@index([taskId, createdAt])
  @@index([actorId])
}

model Project {
  id             String        @id @default(cuid())
  workspaceId    String
  name           String        // 1 to 80
  icon           String?
  description    String        @default("")   // Markdown, up to 10,000
  status         ProjectStatus @default(PLANNED)
  leadId         String?
  targetDate     DateTime?
  startedAt      DateTime?
  completedAt    DateTime?
  createdById    String?
  createdByLabel String
  createdAt      DateTime      @default(now())
  updatedAt      DateTime      @updatedAt
  workspace      Workspace     @relation(fields: [workspaceId], references: [id], onDelete: Cascade)
  lead           User?         @relation("ProjectLead", fields: [leadId], references: [id], onDelete: SetNull)
  tasks          Task[]
  decisions      ProjectDecision[]
  searchVector   Unsupported("tsvector")? @default(dbgenerated())
  @@index([workspaceId, status])
  @@index([leadId])
  @@index([searchVector], type: Gin)
}

model ProjectDecision {
  projectId   String
  decisionId  String
  workspaceId String
  createdAt   DateTime @default(now())
  project     Project  @relation(fields: [projectId], references: [id], onDelete: Cascade)
  decision    Decision @relation(fields: [decisionId], references: [id], onDelete: Cascade)
  @@id([projectId, decisionId])
  @@index([decisionId])
}

model Cycle {
  id           String    @id @default(cuid())
  workspaceId  String
  number       Int
  startsAt     DateTime  // 00:00 in cycleTimeZone on the start day
  endsAt       DateTime  // exclusive
  startedAt    DateTime? // set by the sweep when it begins
  completedAt  DateTime?
  scopeAtStart Int?
  report       Json?     // frozen CycleReport at completion (FR-43, FR-44)
  createdAt    DateTime  @default(now())
  workspace    Workspace @relation(fields: [workspaceId], references: [id], onDelete: Cascade)
  tasks        Task[]
  snapshots    CycleSnapshot[]
  @@unique([workspaceId, number])
  @@index([workspaceId, startsAt])
}

model CycleSnapshot {
  cycleId            String
  day                DateTime  // 00:00 UTC of the zone's calendar day
  scope              Int
  started            Int
  done               Int
  decisionsDelivered Int
  cycle              Cycle     @relation(fields: [cycleId], references: [id], onDelete: Cascade)
  @@id([cycleId, day])
}

model GitHubInstallation {
  id             String    @id @default(cuid())
  installationId BigInt    @unique
  accountLogin   String
  accountType    String    // User | Organization
  suspendedAt    DateTime?
  createdAt      DateTime  @default(now())
  connections    GitHubConnection[]
  repositories   GitHubRepository[]
}

model GitHubConnection {
  id               String    @id @default(cuid())
  workspaceId      String
  installationRef  String
  connectedById    String?
  connectedByLabel String
  whyComments      Boolean   @default(false)
  adrRepoId        BigInt?   // last publish target
  adrPath          String    @default("docs/adr")
  adrPullUrl       String?
  adrPublishedAt   DateTime?
  createdAt        DateTime  @default(now())
  workspace        Workspace @relation(fields: [workspaceId], references: [id], onDelete: Cascade)
  installation     GitHubInstallation @relation(fields: [installationRef], references: [id], onDelete: Cascade)
  @@unique([workspaceId, installationRef])
  @@index([installationRef])
}

model GitHubRepository {
  id              String    @id @default(cuid())
  installationRef String
  repoId          BigInt    @unique
  fullName        String    // owner/name, lower-cased for matching
  isPrivate       Boolean
  defaultBranch   String?
  canWriteContents Boolean  @default(false)
  removedAt       DateTime?
  installation    GitHubInstallation @relation(fields: [installationRef], references: [id], onDelete: Cascade)
  @@index([installationRef])
  @@index([fullName])
}

model GitHubLink {
  id            String           @id @default(cuid())
  workspaceId   String
  taskId        String?
  decisionId    String?
  kind          GitHubLinkKind
  origin        GitHubLinkOrigin
  repoFullName  String           // lower-cased
  number        Int?             // PR or issue
  sha           String?          // commit (40 hex when known; manual short SHAs kept as given)
  mergeSha      String?          // PR merge commit, for Why lookups
  url           String
  title         String?          // up to 256
  state         GitHubLinkState  @default(UNKNOWN)
  reviewRequested Boolean        @default(false)
  closing       Boolean          @default(false)
  branch        String?
  authorLogin   String?
  authorGitHubId BigInt?
  mergedAt      DateTime?
  closedAt      DateTime?
  whyCommentId  BigInt?          // the App's comment on this PR (one per PR per workspace; kept on the first link row)
  whyCommentAt  DateTime?
  createdAt     DateTime         @default(now())
  updatedAt     DateTime         @updatedAt
  task          Task?            @relation(fields: [taskId], references: [id], onDelete: Cascade)
  decision      Decision?        @relation(fields: [decisionId], references: [id], onDelete: Cascade)
  @@unique([taskId, kind, repoFullName, number, sha])
  @@unique([decisionId, kind, repoFullName, number, sha])
  @@index([workspaceId, repoFullName, number])
  @@index([sha])
  @@index([mergeSha])
}

model GitHubDelivery {
  id         String   @id          // X-GitHub-Delivery
  event      String
  receivedAt DateTime @default(now())
  @@index([receivedAt])
}

model Automation {
  id             String    @id @default(cuid())
  workspaceId    String
  name           String    // 1 to 80
  enabled        Boolean   @default(false)
  trigger        WorkEventKind
  conditions     Json      @default("[]")   // RuleCondition[] (validators/automation.ts)
  actions        Json                        // RuleAction[]
  position       String
  createdById    String?
  createdByLabel String
  failureStreak  Int       @default(0)
  lastRunAt      DateTime?
  lastError      String?
  createdAt      DateTime  @default(now())
  updatedAt      DateTime  @updatedAt
  workspace      Workspace @relation(fields: [workspaceId], references: [id], onDelete: Cascade)
  runs           AutomationRun[]
  @@index([workspaceId, trigger, enabled])
}

model AutomationRun {
  id           String               @id @default(cuid())
  automationId String
  workspaceId  String
  eventId      BigInt
  subjectLabel String               // "COM-42", "Decision 7", "Cycle 6"
  outcome      AutomationRunOutcome
  detail       String?              // up to 300
  actionCount  Int                  @default(0)
  createdAt    DateTime             @default(now())
  automation   Automation           @relation(fields: [automationId], references: [id], onDelete: Cascade)
  @@unique([automationId, eventId, subjectLabel])
  @@index([automationId, createdAt(sort: Desc)])
  @@index([workspaceId, createdAt])
}

model WorkEvent {
  id          BigInt        @id @default(autoincrement())
  workspaceId String
  kind        WorkEventKind
  taskIds     String[]      @default([])   // subjects for task and PR triggers
  decisionId  String?
  cycleId     String?
  linkId      String?
  actorId     String?
  ruleId      String?       // set when a rule caused it
  depth       Int           @default(0)
  payload     Json          @default("{}") // small: { from, to, closing, repo, prNumber }
  attempts    Int           @default(0)
  processedAt DateTime?
  createdAt   DateTime      @default(now())
  @@index([workspaceId, id])
}
```

Hand-written SQL in the migration:

- **Backfill (FR-71):** `UPDATE "Decision" d SET "number" = s.rn FROM (SELECT id, row_number() OVER (PARTITION BY "workspaceId" ORDER BY "createdAt", id) AS rn FROM "Decision") s WHERE d.id = s.id;` then `UPDATE "Workspace" w SET "decisionCounter" = coalesce((SELECT max("number") FROM "Decision" WHERE "workspaceId" = w.id), 0);` then `ALTER TABLE "Decision" ADD CONSTRAINT "Decision_number_check" CHECK ("number" IS NOT NULL) NOT VALID; ALTER TABLE "Decision" VALIDATE CONSTRAINT "Decision_number_check";` (Prisma keeps the field optional so H2 to H4 code compiles unchanged; `decisionService.create` always sets it).
- **CHECKs:** `Task`: `char_length("title") BETWEEN 1 AND 200`, `char_length("description") <= 20000`, `"estimate" IS NULL OR "estimate" IN (1,2,3,5,8)`, source columns match `sourceKind` (ACTION_ITEM ⇒ `sourcePageId` and `sourcePageBlockId`; MESSAGE ⇒ `sourceMessageId` or `sourceConversationId`; COMMENT ⇒ `sourceCommentId`). `Workspace`: `"taskPrefix" ~ '^[A-Z][A-Z0-9]{1,4}$'`, `"cycleWeeks" BETWEEN 1 AND 4`, `"cycleStartDay" BETWEEN 1 AND 7`. `Project`: name 1 to 80, description up to 10,000. `TaskComment`: body up to 4,000. `GitHubLink`: exactly one of `taskId`, `decisionId`; PULL_REQUEST and ISSUE have `number`, COMMIT has `sha`. `Automation`: name 1 to 80.
- **Unique partial index:** `Task("sourcePageId", "sourcePageBlockId") WHERE "sourceKind" = 'ACTION_ITEM'` (one task per action item).
- **Search:** `Task.searchVector` generated as `setweight(to_tsvector('simple', coalesce("title", '')), 'A') || setweight(to_tsvector('simple', left(coalesce("description", ''), 20000)), 'B')`; `Project.searchVector` from name (A) and description (B); GIN indexes; the `simple` configuration as elsewhere.
- **Partial indexes:** `Task("dueOn") WHERE "status" IN ('BACKLOG','TODO','IN_PROGRESS','IN_REVIEW') AND "dueOn" IS NOT NULL AND "assigneeId" IS NOT NULL` (due sweep); `WorkEvent("createdAt") WHERE "processedAt" IS NULL` (sweep); `Cycle("endsAt") WHERE "completedAt" IS NULL` (cycle sweep).
- **No other backfill.** Existing workspaces start with no tasks; the prefix is set on first task.

## APIs

All procedures are `protectedProcedure` behind `limited(routeKey, n)` (NFR-9 budgets) and `execute(...)`, inputs from `@repo/validators`. Row 1 registers every router in `root.ts` with its final inputs; each procedure throws `SERVICE_UNAVAILABLE` until its row fills it (the H2 to H4 pattern), except where marked **complete in row 1**.

| Router (file) | Procedures | Row |
| --- | --- | --- |
| `task` (`task.router.ts`) | `create`, `update` (any of the FR-3 fields, with `expectedUpdatedAt` for title and description), `move` (status or assignee or priority plus `beforeId`/`afterId`), `bulkUpdate` (up to 50 ids, one field), `delete`, `get` (by id or key), `list` (filters, group, sort, cursor), `board` (filters, grouping; up to 500 cards), `mine` (cross-workspace, includes H4 action items), `history`, `setPrefix` (managers), `prefix` | 2 (`move`, `board`: 5) |
| `taskComment` (`task-comment.router.ts`) | `list`, `create`, `edit`, `delete` | 3 |
| `delivery` (`delivery.router.ts`) | `forDecision` (progress, counts, tasks, projects, links), `chips` (for up to 100 decision ids), `followUpCandidates`, `createFromFollowUps` (idempotency key), `dismissSuggestion`, `convertActionItems` (page id and block ids, or all), `moveToReplacement` | 4 |
| `project` (`project.router.ts`) | `list`, `get`, `create`, `update`, `setDecisions`, `complete` (with the open-task choice), `delete` | 5 |
| `cycle` (`cycle.router.ts`) | `settings`, `updateSettings` (managers), `list` (current, upcoming, past), `get`, `report`, `trend` | 6 |
| `github` (`github.router.ts`) | `status` (configured, connections — **complete in row 1**), `connectUrl` (signed state), `connection`, `setOptions` (comments), `disconnect`, `repositories`, `addLink`, `removeLink`, `refreshLink`, `linksForTask`, `linksForDecision` | 7 |
| `why` (`why.router.ts`) | `lookup` (input text, optional repository for bare SHAs), `forTask` (the Why panel chain) | 8 |
| `automation` (`automation.router.ts`) | `list`, `get`, `create`, `update`, `setEnabled`, `reorder`, `delete`, `runs`, `templates` | 9 |
| `adr` (`adr.router.ts`) | `preview` (one decision, Markdown), `publishTargets` (repositories the App can write), `publish`, `publishStatus` | 10 |
| `decision` (existing) | `create` sets `number` (row 1); `finalize` and `supersede` write work events (row 1); `listByWorkspace` accepts `health: "decided-no-plan"` (row 4) | 1, 4 |
| `search` (existing) | `query` accepts types `TASK` (row 2) and `PROJECT` (row 5) | 2, 5 |
| `savedView` (existing) | page `TASKS` | 2 |
| Route `app/api/github/setup/route.ts` | GET: GitHub's post-install redirect (`installation_id`, `setup_action`, `code`, `state`); verifies and connects; redirects to settings | 7 |
| Route `app/api/github/webhook/route.ts` | POST: verify, de-duplicate, dispatch (`server/github/webhook.ts`) | 7 |
| Route `app/api/work/sweep/route.ts` | POST with `DIGEST_RUN_SECRET`: stale work events, then each row's sweep step (slot list), for up to 45 seconds; answers `{ done }` | 1 (+ slots 2, 6, 9) |
| Route `app/api/decisions/[decisionId]/adr/route.ts` | GET: one ADR as `text/markdown` attachment; member access | 10 |
| Route `app/api/workspaces/[workspaceId]/adr/route.ts` | GET: the zip (`application/zip`), streamed; member access; query `types`, `statuses`, `names` | 10 |

Output types row 1 writes in `packages/validators/src/task.ts` (and siblings) so UI rows build against them before the services exist: `TaskListItem`, `TaskDetail` (with `viewer: { canDelete }`, `source`, `decision: DecisionSummary | null`), `TaskHistoryItem`, `TaskCommentView`, `BoardColumn`, `MyTaskItem` (task or action item), `DeliverySummary` (`{ total, done, canceled, byStatus, delivered, deliveredAt }`), `DeliveryChip`, `FollowUpCandidate`, `ProjectListItem`, `ProjectDetail`, `CycleSettings`, `CycleListItem`, `CycleReport`, `CycleTrendPoint`, `GitHubStatus`, `GitHubLinkView`, `WhyChain`, `WhyResult`, `RuleCondition`, `RuleAction`, `AutomationView`, `AutomationRunView`, `AdrOptions`.

## Shared modules (row 1, complete, not stubs)

- **Keys** `lib/work/keys.ts`: `proposePrefix(workspaceName)`, `isValidPrefix`, `formatKey(prefix, number)`, `parseKey(text, prefixes)`, `findKeys(text, prefixes)` (word-boundary regex, case-insensitive, de-duplicated, at most 20), `findClosingKeys(text, prefixes)` (`(close[sd]?|fix(e[sd])?|resolve[sd]?)\s*:?\s+<key>`), `branchName(prefix, number, title)`, `findDecisionUrls(text, origin)`. Unit-tested.
- **Follow-ups** `lib/work/followups.ts`: `followUpLines(decision)` (FR-18: column or template list lines, markers stripped, 200 characters), `normalizeLine`. Unit-tested.
- **Limits and labels** `lib/work/limits.ts` (`MAX_TITLE` 200, `MAX_DESCRIPTION` 20,000, `MAX_COMMENT` 4,000, `MAX_PROJECTS` 200, `MAX_PROJECT_DECISIONS` 10, `MAX_BOARD` 500, `MAX_BULK` 50, `MAX_LINKS_PER_ITEM` 50, `MAX_KEYS_PER_ITEM` 20, `MAX_RULES` 25, `MAX_CONDITIONS` 5, `MAX_ACTIONS` 5, `MAX_DEPTH` 3, `HOURLY_ACTIONS` 300, `FAILURE_STREAK_OFF` 5, `RUN_RETENTION_DAYS` 30, `EVENT_RETENTION_DAYS` 30, `DELIVERY_RETENTION_DAYS` 7, `WEBHOOK_MAX_BYTES` 5 MB, `WHY_COMMENT_MIN_MS` 60,000, `ADR_MAX_FILES` 2,000, `DUE_HOUR` 8, `DECIDED_NO_PLAN_DAYS` 7); `lib/work/labels.ts` (status, priority, project status, link state labels and icons with text, actor labels: FRD States and copy); `lib/work/statuses.ts` (`OPEN_STATUSES`, `isOpen`, board column order).
- **Numbering** `server/work/numbering.ts`: `nextTaskNumber(tx, workspaceId)` (`UPDATE "Workspace" SET "taskCounter" = "taskCounter" + 1, "taskPrefix" = coalesce("taskPrefix", $proposed) WHERE id = $1 RETURNING "taskCounter", "taskPrefix"`), `nextDecisionNumber(tx, workspaceId)` (same on `decisionCounter`). Row 1 calls `nextDecisionNumber` in `decisionService.create`.
- **Delivery** `server/work/delivery.ts`: `deliveryCounts(db, decisionIds)` (one `groupBy` on `(decisionId, status)`), `recomputeDelivery(tx, decisionId, actor)`: locks the decision row (`lockDecision`), counts, sets `deliveredAt` when the FR-23 condition becomes true (writes DECISION_DELIVERED activity, a DECISION_DELIVERED work event and calls `planDecisionDelivered` (row 4 stub)) and clears it when false; emits nothing itself (the caller's task notice and the activity notice cover it). Every task service path that changes `status` or `decisionId` calls it for the old and new decision.
- **Access** `server/work/work.access.ts`: `requireWorkMember(db, userId, workspaceId)` (role), `requireTask(db, userId, taskIdOrKey)` (resolves keys with aliases; NOT_FOUND across workspaces), `requireManager`, `canDeleteTask(role, task, userId)`, `canDeleteProject`.
- **Task writes** `server/work/task-write.ts`: `applyTaskChanges(tx, task, changes, actor)` — the one function that changes task fields for members, rules, GitHub and the sweep: validates values against the workspace (assignee is a member, project and cycle belong, decision not deleted), sets status timestamps (FR-4), writes one `TaskEvent` per changed field, writes work events (TASK_STATUS_CHANGED, TASK_ASSIGNED, with `depth` and `ruleId` from the actor), calls `recomputeDelivery` and the action-item mirror hook (`mirrorTaskToActionItem`, row 4 stub), and returns the changed fields for notices. `actor` is `{ kind: "member", userId, label } | { kind: "rule", ruleId, label, depth } | { kind: "github" } | { kind: "system" }`. Row 2 builds every task mutation on it; rows 4, 6, 7 and 9 call it.
- **Work events** `server/work/events.ts`: `recordWorkEvent(tx, event)`; `scheduleWorkProcessing(workspaceId)` (calls `after(() => processWorkEvents(workspaceId, deadline))`, de-duplicated per request); `processWorkEvents(workspaceId?, deadline)`: claims unprocessed events in id order with `SELECT ... FOR UPDATE SKIP LOCKED LIMIT 20`, calls each registered handler (`WORK_EVENT_HANDLERS`, a slot list: row 8 `whyCommentHandler`, row 9 `automationHandler`) inside `withLiveChanges`, sets `processedAt` on success or increments `attempts` (gives up at 5 with `captureError`).
- **GitHub configuration** `server/github/config.ts`: `githubAppConfig()` returns `{ appId, slug, clientId, clientSecret, privateKey, webhookSecret }` or `null` unless all six variables are set (the private key accepts real newlines or `\n`); `githubConfigured()`; `installUrl(state)` (`https://github.com/apps/<slug>/installations/new?state=<state>`).
- **GitHub client interface** `server/github/client.ts`: `GitHubClient` interface (`appInstallations`, `installationRepositories(installationId)`, `userInstallations(userToken)`, `exchangeCode(code)`, `getPull(installationId, repo, number)`, `getIssue`, `getCommit`, `pullsForCommit(installationId, repo, sha)`, `createComment`, `updateComment`, `publishFiles(installationId, repo, { branch, base, path, files, message, title, body })`) with `setGitHubClientForTests(fake)`; row 1 ships the interface, the fake (`server/github/fake-client.ts`) and `getGitHubClient()` that returns `null` when not configured; row 7 implements the real client.
- **Membership hook** `server/work/work-membership.ts`: `workAfterMemberLeft(tx, workspaceId, userId)` (FR-79: unassign open tasks with `applyTaskChanges` as system, clear project lead). Row 1 adds the one-line calls in `workspace.service.ts` (`removeMember`, `leave`) beside H3's and H4's hooks.
- **Templates for markdown text** `lib/work/plain.ts`: `markdownToPlain(text, max)` for titles made from messages and comments.

## Tasks and delivery

- **Create** (row 2): `taskService.create` in one transaction: `nextTaskNumber`, position (`generateKeyBetween(lastInStatus, null)`), insert, `TaskEvent` "created", TASK_CREATED activity (subject TASK, summary `{ key, title }`), TASK_CREATED work event, `recomputeDelivery` when a decision is set, notification events (assigned, mentions). Then `scheduleWorkProcessing`.
- **List and board** (rows 2 and 5): one Prisma query with the filter object built by `server/services/task.query.ts` (`taskWhere(filters, viewer)`), cursor on `(sortKey, id)`; board groups in memory (at most 500 cards; "Show more" per column beyond 50).
- **My tasks** (row 2): tasks `assigneeId = me` and open across my workspaces, plus H4 `PageTask` rows `assigneeId = me AND NOT checked AND taskId IS NULL` filtered by `readablePageFilter`, merged and grouped in the member's zone.
- **Delivery section** (row 4): `delivery.forDecision` loads the decision (member check), tasks (`decisionId`), `ProjectDecision` projects with their counts, and links (on those tasks or the decision), in parallel.
- **Follow-ups** (row 4): `followUpCandidates` subtracts lines whose `normalizeLine` equals the `sourceQuote` of an existing FOLLOW_UP task of the decision. `createFromFollowUps` uses `idempotencyKey = "fu:<decisionId>:<sha1(normalized line)>"` per task, so a repeated call returns the existing tasks.
- **Finalize suggestion** (row 4): the record shows the banner when `followUpCandidates` is non-empty, there are no tasks, and the viewer is the finalizer or owner and has not dismissed it (row 1 adds `UserPreference.dismissedKeys String[]`; "Not now" appends `followups:<decisionId>`, capped at the latest 200 keys).
- **Action items** (row 4): `convertActionItems` loads the page with `requirePage(read)` (H4), creates tasks with `idempotencyKey = "ai:<pageId>:<blockId>"`, sets `PageTask.taskId`, and runs `editPageDoc(pageId, actor, setBlockAttrs(blockId, { taskId }))`. The mirror both ways:
  - task → page: `mirrorTaskToActionItem(tx, task, changes)` after commit, when status crosses into or out of Done/Canceled and the task has `sourceKind = ACTION_ITEM`: `editPageDoc(..., setBlockAttrs(blockId, { checked }))` unless the `PageTask.checked` already matches.
  - page → task: H4's derive upserts `PageTask`; row 1 adds a one-line hook call in H4's `server/pages/derive.ts` after the task upsert: `afterActionItemsDerived(tx, changed)` (row 4 fills it), which for rows with `taskId` whose `checked` changed calls `applyTaskChanges(..., { status: checked ? "DONE" : "TODO" }, system)` unless the task is already closed (or already open).
- **Tasks from messages and comments** (row 4): `CreateTaskAction` opens the form with `?fromMessage=` or `?fromComment=`; `taskService.create` accepts `source: { kind, id }`, re-checks the member can read it (H3 `requireConversation`, discussion read), and stores the quote and conversation id; private conversations show the generic title to non-participants (the `decision.sources.ts` helpers).
- **Superseded** (row 4): `moveToReplacement` reads `DecisionSupersession`, updates open tasks through `applyTaskChanges` (history per task), recomputes both decisions.
- **Decided, no plan** (row 4): `DECISION_HEALTH_FILTERS` gains `decided-no-plan` (row 1, validators); the filter in `decision-insights.service.ts` and `lib/decision-filters.ts` is `{ status: DECIDED, decidedAt < now - 7 days, type != POLICY, tasks: none }` (row 4 slot line).

## GitHub integration

### Connect

1. `github.connectUrl({ workspaceId })` (manager) returns `installUrl(state)` with `state = base64url(JSON { w, u, exp: now + 10 min, n: random }) + "." + HMAC-SHA256(JWT_SECRET, "github-install-v1" + payload)`.
2. GitHub installs the App, asks the installer to authorize it (the App's "Request user authorization (OAuth) during installation" setting), and redirects to `/api/github/setup?code=…&installation_id=…&setup_action=install&state=…`. When the App is already installed and the manager only needs to connect another workspace, the settings page offers "Use an existing installation", which goes through GitHub's authorize URL (`https://github.com/login/oauth/authorize?client_id=<app client id>&state=…`) and returns to the same route without `installation_id`; the route then lists the user's installations to choose from.
3. The route requires a signed-in session whose user id equals `state.u` and who is still a manager of `state.w`, the state unexpired; exchanges `code` with the App's client id and secret (`POST https://github.com/login/oauth/access_token`); calls `GET /user/installations` with that user token and requires `installation_id` to be listed; drops the token; upserts `GitHubInstallation` (account login and type from the listing), fetches its repositories with an installation token (`GET /installation/repositories`, paginated, `canWriteContents` from `permissions`), creates `GitHubConnection`, writes GITHUB_CONNECTED; checks prefix uniqueness across the installation's workspaces (FR-2); redirects to `/workspace/<w>/settings/github?connected=1`.

### Webhook

`app/api/github/webhook/route.ts` → `server/github/webhook.ts`:

1. Without `githubAppConfig()` answer 503 without reading the body. Reject `content-length` over 5 MB (413); read the raw body as bytes (stop at 5 MB).
2. `verifySignature(raw, header, secret)`: `sha256=` + hex HMAC, compared with `timingSafeEqual` on equal-length buffers; failure 401.
3. `INSERT INTO "GitHubDelivery" ... ON CONFLICT DO NOTHING RETURNING id`; no row → 200 `{ duplicate: true }`.
4. Parse JSON; dispatch by `X-GitHub-Event` inside `withLiveChanges`: `installation` (deleted, suspend, unsuspend, new_permissions_accepted → refresh repositories), `installation_repositories` (added, removed), `pull_request`, `push`, `issues`; anything else 204.
5. **Pull request:** find connections for `installation.id` (skip if none or suspended); for each connected workspace, keys = `findKeys(title + " " + head.ref + " " + body, prefixesOf(workspace))`, decision ids = `findDecisionUrls(body, origin)` filtered to that workspace; `syncItemLinks(workspace, item, targets)` upserts `GitHubLink` rows (origin WEBHOOK) with title (256), state (`merged` → MERGED, `draft` → DRAFT, `closed` → CLOSED, else OPEN), `reviewRequested` (`requested_reviewers` non-empty), branch, author login and id, merge commit SHA, closing flag (`findClosingKeys` over title and body), and deletes WEBHOOK links of this item no longer named; each added, removed or state-changed link writes a `TaskEvent` (actor GitHub) and the notices `github.changed` (`i`, `x`); work events per linked task: `opened`/`reopened` → PR_OPENED, `ready_for_review` → PR_READY, `closed` with `merged` → PR_MERGED, `closed` without → PR_CLOSED, each with `{ closing, repo, prNumber, authorGitHubId }`; and LINKS_CHANGED when the set of links changed or a status changed (for why comments).
6. **Push:** for each commit (at most 100, from `commits[]`), keys from the message; links of kind COMMIT with the full SHA, the first line of the message as title (256), author login; no work events.
7. **Issues:** like pull requests on title and body, kinds ISSUE, states OPEN/CLOSED; no work events.
8. `scheduleWorkProcessing` for each workspace touched; answer 200 `{ ok: true }`.

Bodies are never stored: only `findKeys`, `findClosingKeys` and `findDecisionUrls` read them, in memory.

### Client

`server/github/app-client.ts` (row 7) implements `GitHubClient`: `appJwt()` (header `{ alg: "RS256", typ: "JWT" }`, payload `{ iat: now - 60, exp: now + 540, iss: appId }`, signed with `createSign("RSA-SHA256")` and the private key), `installationToken(installationId)` (`POST /app/installations/<id>/access_tokens`, cached in memory for the invocation only), requests with `fetch`, `accept: application/vnd.github+json`, `x-github-api-version: 2022-11-28`, `user-agent: Commons`, a 5-second timeout, and errors mapped to `AppError("BAD_GATEWAY", "GitHub didn't answer. Try again.")`. `publishFiles` delegates to `server/github/publish.ts` (a row 1 stub that row 10 fills), which uses the Git Data API: get the base branch ref, create a tree with inline file contents under the folder (`base_tree` = base commit's tree, so files outside the folder stay), create a commit, create or force-update `refs/heads/commons/adrs`, then find an open pull request from that branch or create one.

### Author matching

`server/github/authors.ts` (row 7): `membersForGitHubIds(workspaceId, ids)` joins `OAuthAccount` (provider GITHUB, `providerUserId` = id as string) with `WorkspaceMember`. Links store `authorGitHubId`; views resolve the member at read time (so erasure, which deletes `OAuthAccount`, removes the match).

## Why is this here?

- **Chain** `server/services/why.service.ts` (row 8): `whyForTask(task)` → `{ task, decision: { number, question, status, outcome, owner, decidedAt, excerpt, delivery } | null, decisionSource, taskSource }`, with the decision source described by `decision.sources.ts` rules (private conversation and page sources generic unless the viewer can read them) and the excerpt the first 280 characters of `rationale` or the first template field (`templateValues`).
- **Lookup** `why.lookup({ text, repo? })`: parse with `lib/work/github-urls.ts` (row 1, complete: `parseGitHubUrl` for pull, issue and commit URLs, `isSha`). Query `GitHubLink` in the member's workspaces by `(repoFullName, number)`, or `sha`/`mergeSha` prefix (≥7, `LIKE $1 || '%'` on the indexed columns); when nothing matches and the input is a commit in a repository of one of the member's connections, call `pullsForCommit` and query again by the returned PR numbers; cache the GitHub answer in Redis for 10 minutes (`why:<repo>:<sha>`). Results group by link and include `whyForTask` for each task and the decision chain for decision links.
- **Pull request comment** `whyCommentHandler` (row 8, a work-event handler for LINKS_CHANGED and decision status changes on linked decisions): when the workspace's connection has `whyComments`, build the text with `lib/work/why-comment.ts` (pure; FR-59 content only), and create or update the comment (`whyCommentId` kept on the first link row of that PR in that workspace), at most once a minute per PR (`whyCommentAt`); when no links remain, edit to the unlinked text. Decision finalize and supersede write work events already; the handler also refreshes comments of PRs linked to that decision's tasks.

## Automations

- **Schemas** `packages/validators/src/automation.ts` (row 1): discriminated unions `RuleCondition` (`{ type: "project", op: "is" | "isNot" | "isEmpty", projectId? }`, `priority`, `assignee`, `status`, `hasDecision`, `decisionType`, `prCloses`, `repository`, `createdBy`) and `RuleAction` (`setStatus`, `setPriority`, `assign` with `to: { kind: "member", userId } | { kind: "decisionOwner" } | { kind: "prAuthor" } | { kind: "nobody" }`, `moveToProject`, `addToCycle` with `which: "current" | "next"`, `createFollowUpTasks`, `notify` with `who` and `message`, `postInChannel` with `conversationId` and `message`, `comment` with `body`), `TRIGGER_CONDITIONS` (which conditions apply to which trigger), `TRIGGER_ACTIONS`, and `ruleSchema` with the limits. `lib/work/rule-summary.ts` (row 1, complete) writes the plain-language sentence.
- **Engine** `server/automation/engine.ts` (row 9): `automationHandler(event)`: skip when `event.depth >= MAX_DEPTH`; load enabled rules for `(workspaceId, trigger)` in position order (TASK_STATUS_CHANGED rules also filter `from`/`to` from the trigger config inside `conditions`); subjects = tasks (`event.taskIds`), the decision, or the cycle; for each rule × subject: insert `AutomationRun` placeholder by unique `(automationId, eventId, subjectLabel)` (conflict → already ran, skip); check the hourly budget (`count(*)` of DONE runs' `actionCount` in the last hour for the workspace, or a Redis counter `auto:<w>:<hour>`); evaluate `matches(conditions, state)` (pure, `server/automation/conditions.ts`, unit-tested); run actions in order through `server/automation/actions.ts`, each calling the real service function with actor `{ kind: "rule", ruleId, label: "Commons automation · <name>", depth: event.depth + 1 }` (task changes via `applyTaskChanges`; follow-ups via `deliveryService.createFromFollowUps` as system; notify via the `automation_notify` notification event; post in channel via H3's `messageService.postSystem(tx, conversation, actor, metadata)` with a new system action `automation_post` (`{ ruleName, text }`, added to `SystemMetadata` by row 1 and rendered by row 9's one-line case in the system-line renderer), only in public, non-archived channels; comment via `taskCommentService.createAsRule`); record outcome and detail; update `failureStreak`, `lastRunAt`, `lastError`; at 5 failures set `enabled = false`, write AUTOMATION_DISABLED and notify managers.
- **Overdue trigger** (row 9 sweep step): open tasks with `dueOn < today` (assignee's zone, or UTC when unassigned) and `overdueEventFor IS DISTINCT FROM dueOn` → TASK_OVERDUE event, set `overdueEventFor`.
- **Cycle ended** is written by row 6's completion step (row 1 defines the event kind).
- **Templates** `lib/work/automation-templates.ts` (row 9).

## Cycles

- **Settings** (row 6): `updateSettings` validates, stores, and rebuilds upcoming cycles (`server/work/cycles.ts`: `cycleWindows(settings, from, count)` pure and unit-tested across DST changes with `Intl` zone offsets, as H3's `lib/realtime/zoned.ts` does).
- **Sweep step** `runCycles(now)` (row 6): for each workspace with cycles on, under `pg_advisory_xact_lock(hashtext('cycles:' || workspaceId))`: complete cycles whose `endsAt <= now` (compute the report with `server/work/cycle-report.ts`, freeze it into `report`, final snapshot, roll over open tasks through `applyTaskChanges` as system with field `carried_over`, write CYCLE_COMPLETED and a CYCLE_ENDED work event), start the next (`startedAt`, `scopeAtStart`, CYCLE_STARTED), ensure two upcoming exist, and take the daily snapshot when the zone's day has no row yet.
- **Report** `cycleReport(cycleId)` (row 6): for an open cycle computes live from tasks, `TaskEvent` rows (`field = "cycle"` to know when tasks were added, `carried_over`), snapshots and decisions (`deliveredAt`, `decidedAt` within `[startsAt, endsAt)`); for a completed cycle returns the frozen JSON. Median lead time = median of `deliveredAt - decidedAt` in days for decisions delivered in the cycle. Trend = last six completed cycles' frozen reports.

## ADR export

- **Renderer** `lib/work/adr.ts` (row 10, pure, server-safe): `renderAdr(decision: AdrDecision, options: { names, linkMode: "relative" | "absolute", origin })` → Markdown; `adrFileName(number, question)`; `renderAdrIndex(decisions)`. `AdrDecision` is loaded by `server/services/adr.service.ts` `loadAdrDecisions(workspaceId, filter)` (decision with type fields, options matrix, assumptions, dissent, links, supersession, owner, approving reviewers, tasks with keys and status, GitHub links, resolved source title). Front matter values are YAML-escaped (double-quoted, `"` and `\` escaped, newlines removed). Snapshot tests per decision type.
- **Zip** (row 10): `fflate`'s `Zip` with `ZipDeflate` streamed into a `ReadableStream` response, decisions loaded 100 at a time.
- **Publish** (row 10): `adr.publish({ workspaceId, repoId, path, names })` (manager, rate-limited, one at a time per workspace via advisory lock) renders all files with `linkMode: "relative"` and calls `publishFiles`; stores `adrRepoId`, `adrPath`, `adrPullUrl`, `adrPublishedAt` on the connection.

## Background work

- **Work sweep** `app/api/work/sweep/route.ts` and `server/work/sweep.ts` (row 1): `runWorkSweep(now, deadline)` processes work events unprocessed for more than 30 seconds, deletes processed events and runs older than 30 days and `GitHubDelivery` rows older than 7 days, then runs the slot steps: row 2 `tasksDue(now)` (TASK_DUE: open tasks with an assignee whose `dueOn` is today in the assignee's zone, after `DUE_HOUR`, `dueNotifiedFor IS DISTINCT FROM dueOn` → `task_due` event with dedupe `task-due:<taskId>:<day>`, then set `dueNotifiedFor`), row 6 `runCycles(now)`, row 9 `overdueEvents(now)`.
- **Workflow** `.github/workflows/work-sweep.yml` (row 1): `*/10 * * * *` and `workflow_dispatch`, POSTs `https://collab-platform-web.vercel.app/api/work/sweep` with `DIGEST_RUN_SECRET` until `done`, exits quietly when the secret is not set (copy of `realtime-sweep.yml`).
- **Notifications** (planners in `server/services/work-notifications/`, each owned by one row; row 1 adds the event types to `NotificationEvent` and calls stubs returning `[]`): `planTaskAssigned` (row 2; dedupe `task-assigned:<taskId>:<assigneeId>:<minute>`), `planTaskDue` (row 2), `planTaskMentions` (row 3; `task-mention:<taskId>:<source id>:<userId>`), `planTaskComment` (row 3; `task-comment:<taskId>:<recipient>:<n>` as H4's comment rule), `planDecisionDelivered` (row 4; `delivered:<decisionId>:<deliveredAt>`), `planAutomationNotify` (row 9; `auto:<runId>:<userId>`). Recipients are filtered to current workspace members.
- **Home "Needs you"** (sources in `home.service.ts` slot list): row 2 `taskNeeds` (kind `TASK`: my open tasks due today or overdue). `NeedItem` gains `taskId` (exactly one of `discussionId`, `decisionId`, `pageId`, `taskId` set, plus H3's).

## Live updates

- `packages/validators/src/live.ts` (row 1): `LIVE_KINDS` gains `task.changed`, `task.comments`, `tasks.mine`, `project.changed`, `cycle.changed`, `github.changed`, `automation.changed`. The notice gains optional `i` (task id) and `j` (project id).
- `server/live/fromActivity.ts` (row 1): TASK_* → `task.changed` with `i` (and `x` when the task has a decision); PROJECT_* → `project.changed` with `j`; CYCLE_* → `cycle.changed`; DECISION_DELIVERED → `decision.edited` with `x` (so every decision view, chip and Delivery section refreshes); GITHUB_* → `github.changed`; AUTOMATION_* → `automation.changed`.
- Field edits without activity call `emitLive` from the services: `task.changed` (`w`, `i`, `x` for old and new decision, `j` for old and new project; no `by` for rule and GitHub actors, FR-70), `task.comments` (`i`), `tasks.mine` (personal, `u` = old and new assignee), `github.changed` (`w`, `i`, `x`), `cycle.changed` (`w`) from the sweep, `automation.changed` (`w`) after runs (log) and rule edits.
- `lib/live/rules.ts` (row 1; `LiveTarget.match` accepts `i` and `j`):
  - `task.changed` → `task.get` (i → `taskId`), `task.list` (w), `task.board` (w), `task.history` (i), `task.mine`, `delivery.forDecision` (x → `decisionId`), `delivery.chips` (w), `project.list` (w), `project.get` (j → `projectId`), `cycle.list` (w), `cycle.get` (w), `cycle.report` (w), `why.forTask` (i), `search.query`, `home.needsYou`.
  - `task.comments` → `taskComment.list` (i), `task.history` (i).
  - `tasks.mine` (personal) → `task.mine`, `home.needsYou`.
  - `project.changed` → `project.list` (w), `project.get` (j), `delivery.forDecision`, `task.list` (w), `search.query`.
  - `cycle.changed` → `cycle.list`, `cycle.get`, `cycle.report`, `cycle.trend`, `cycle.settings` (w), `task.list` (w), `task.board` (w).
  - `github.changed` → `github.connection`, `github.repositories` (w), `github.linksForTask` (i), `github.linksForDecision` (x), `delivery.forDecision` (x), `task.list` (w), `task.board` (w), `why.forTask` (i).
  - `automation.changed` → `automation.list`, `automation.get`, `automation.runs` (w).
  - The shared `decision` target list gains `delivery.forDecision` (x), `delivery.chips`, `why.forTask` and `task.get`, so Why panels, chips and Delivery follow every decision change.
- Every row's Playwright test checks that a second browser context updates (two members), including changes made by a simulated webhook or a rule run (FR-78).

## Client

| Area | Files |
| --- | --- |
| Shells (row 1, then owners) | Routes `app/(workspace)/workspace/[workspaceId]/tasks/page.tsx`, `tasks/[taskKey]/page.tsx`, `projects/page.tsx`, `projects/[projectId]/page.tsx`, `cycles/page.tsx`, `cycles/[cycleNumber]/page.tsx`, `automations/page.tsx`, `settings/github/page.tsx`, `why/page.tsx`, `app/(workspace)/my-tasks/page.tsx`; `components/work/TaskView.tsx` (header, rail, body and panel slots), `components/work/TasksPage.tsx` (view switch slot) |
| Tasks (row 2) | `components/work/tasks/TaskForm.tsx` (dialog and sheet, `C` shortcut hook `useCreateTaskShortcut`), `TaskList.tsx`, `TaskRow.tsx`, `FilterBar.tsx`, `GroupSortMenu.tsx`, `StatusMenu.tsx`, `PriorityMenu.tsx`, `AssigneeMenu.tsx`, `DueDateMenu.tsx`, `DecisionPicker.tsx`, `TaskRail.tsx`, `MyTasks.tsx`, `TaskNeedActions.tsx`, `PrefixSetting.tsx`; `hooks/useTask.ts` |
| Task page (row 3) | `components/work/task/TaskHeader.tsx`, `TaskDescription.tsx`, `TaskActivity.tsx`, `TaskComment.tsx`, `TaskHistoryLine.tsx` |
| Delivery (row 4) | `components/work/delivery/DeliveryPanel.tsx`, `DeliveryChip.tsx`, `FollowUpsDialog.tsx`, `FollowUpBanner.tsx`, `MoveToReplacement.tsx`, `ConvertToTask.tsx`, `CreateTaskAction.tsx` |
| Projects and boards (row 5) | `components/work/projects/ProjectsPage.tsx`, `ProjectCard.tsx`, `ProjectForm.tsx`, `ProjectPage.tsx`, `ProjectField.tsx`, `CompleteProjectDialog.tsx`; `components/work/board/Board.tsx`, `BoardColumn.tsx`, `TaskCard.tsx`, `useBoardKeyboard.ts` (pick-up pattern, announcements), `MoveToMenu.tsx` |
| Cycles (row 6) | `components/work/cycles/CyclesOverview.tsx`, `CyclePage.tsx`, `CycleReport.tsx`, `BurnUpChart.tsx` (SVG, with `DataTable`), `ThroughputPanel.tsx`, `TrendChart.tsx`, `CycleField.tsx`, `CycleSettings.tsx` |
| GitHub (row 7) | `components/work/github/GitHubSettings.tsx`, `ConnectionCard.tsx`, `GitHubLinks.tsx`, `AddLinkDialog.tsx`, `LinkStateBadge.tsx`, `CopyBranchName.tsx` |
| Why (row 8) | `components/work/why/WhyPanel.tsx`, `WhyLookup.tsx`, `WhyResult.tsx`, `WhyCommandItem.ts` |
| Automations (row 9) | `components/work/automations/AutomationsPage.tsx`, `RuleBuilder.tsx`, `TriggerPicker.tsx`, `ConditionRow.tsx`, `ActionRow.tsx`, `RuleLog.tsx`, `TemplateGallery.tsx` |
| ADR (row 10) | `components/work/adr/DownloadAdrItem.tsx`, `ExportAdrsDialog.tsx`, `PublishAdrsDialog.tsx`, `DecisionNumber.tsx` |

Charts follow the `dataviz` guidance already used by H2's health cards (one accent series, text labels, a table alternative); no chart library is added (inline SVG).

**Cross-row stubs.** Every component, hook or service one row needs from another is created by row 1 as a typed stub with its final props or signature (components render nothing; services throw `SERVICE_UNAVAILABLE`; planners, needs sources and handlers return `[]` or do nothing). The owning row replaces the stub body. Stubs: `TaskForm`, `DecisionPicker`, `StatusMenu`, `AssigneeMenu`, `taskNeeds`, `TaskNeedActions`, `tasksDue` (no-op), `planTaskAssigned`, `planTaskDue` (row 2); `TaskActivity`, `planTaskMentions`, `planTaskComment`, `taskCommentService.createAsRule` (row 3); `DeliveryPanel`, `DeliveryChip`, `FollowUpBanner`, `ConvertToTask`, `CreateTaskAction`, `mirrorTaskToActionItem` (no-op), `afterActionItemsDerived` (no-op), `planDecisionDelivered`, `deliveryService.createFromFollowUps` (row 4); `Board`, `TaskCard`, `ProjectField` (row 5); `CycleField`, `CycleSettings`, `runCycles` (no-op) (row 6); `GitHubLinks`, `CopyBranchName`, `GitHubSettings` (row 7); `WhyPanel`, `WhyCommandItem`, `whyCommentHandler` (no-op) (row 8); `automationHandler` (no-op), `overdueEvents` (no-op), `planAutomationNotify` (row 9); `DownloadAdrItem`, `DecisionNumber`, `publishFiles` in `server/github/publish.ts` (row 10).

**Slot lists.** Each shared file gets a marked list, one placeholder line per row; a row replaces only its own line, so parallel rows conflict only on adjacent single lines, resolved on rebase (the H2 to H4 pattern):

```tsx
{/* H5 slots (<place>): work rows replace their own placeholder with one line. */}
{/* H5 row 4: <DeliveryPanel decisionId={decision.id} workspaceId={workspaceId} /> */}
{/* /H5 slots */}
```

| Shared file | Slots |
| --- | --- |
| `components/workspace/WorkspaceNavigation.tsx` | workspace sections: row 2 "Tasks", row 5 "Projects", row 6 "Cycles", row 9 "Automations"; global items: row 2 "My tasks", row 8 "Why is this here?" |
| `components/workspace/WorkspaceSettings.tsx` | sections: row 2 `PrefixSetting`, row 6 `CycleSettings`, row 7 link to GitHub settings |
| `components/work/TaskView.tsx` (row 3 owns after row 1) | rail: row 2 `TaskRail` fields, row 5 `ProjectField`, row 6 `CycleField`; header actions: row 7 `CopyBranchName`; panels: row 8 `WhyPanel`, row 7 `GitHubLinks`; activity: row 3 `TaskActivity` |
| `components/work/TasksPage.tsx` (row 2 owns after row 1) | view switch: row 5 `Board` |
| `components/work/board/TaskCard.tsx` (row 5 owns) | badges: row 7 PR state |
| Decision record page | record header: row 4 `DeliveryChip`, row 10 `DecisionNumber`; record actions: row 4 "Create tasks from follow-ups", row 10 `DownloadAdrItem`; record body: row 4 `FollowUpBanner` and `DeliveryPanel` (with row 7's link list inside it through `GitHubLinks` for the decision) |
| Decision list row, timeline row and Home "Decided this week" item | row 4 `DeliveryChip` |
| Decisions page toolbar | row 10 "Export ADRs" |
| `components/conversation/MessageItem.tsx` and `components/comment/CommentList.tsx` (menus) | row 4 `CreateTaskAction` |
| H4 `components/pages/meeting/MeetingPanel.tsx` and `app/(workspace)/action-items/page.tsx` | row 4 `ConvertToTask` (added when H4 row 11 has merged) |
| `server/services/decision-insights.service.ts` and `lib/decision-filters.ts` | health filters: row 4 `decided-no-plan` |
| `components/home/HomePage.tsx` | needs actions: row 2 `TaskNeedActions` |
| `server/services/home.service.ts` | `needsYou` sources: row 2 `taskNeeds` |
| `server/services/notification.service.ts` | work planners: rows 2, 3, 4, 9 |
| `components/command/commandItems.ts` | row 2 tasks by key and "New task", row 5 projects, row 8 "Why is this here?" and GitHub URL detection |
| `server/services/search.service.ts` | row 2 TASK branch, row 5 PROJECT branch |
| `server/work/sweep.ts` | row 2 `tasksDue`, row 6 `runCycles`, row 9 `overdueEvents` |
| `server/work/events.ts` (`WORK_EVENT_HANDLERS`) | row 8 `whyCommentHandler`, row 9 `automationHandler` |
| `server/work/task-write.ts` (hooks) | row 4 `mirrorTaskToActionItem` |
| H4 `server/pages/derive.ts` | row 4 `afterActionItemsDerived` (the call is added by row 1) |
| `components/activity/RecentActivity.tsx` | sentences for the new kinds (row 1, complete) |

Design follows `docs/DESIGN_SYSTEM.md` (dashboard layout, full width, Canopy tokens), light and dark, phone to desktop. The task page uses a reading column (about 760 px) with the rail docked right at 1024 px and wider; boards and lists use the full width.

## Security and privacy

- **Access:** every query and mutation checks membership with `requireWorkMember` or `requireTask`; managers-only actions use `requireManager`; keys resolve only within workspaces the caller belongs to (NOT_FOUND otherwise).
- **Webhook:** signature first (raw bytes, constant time), size cap, delivery de-duplication; installation must have a connection; repositories removed or suspended are ignored; a payload naming keys of a workspace not connected to that installation links nothing.
- **Setup route:** state signed with `JWT_SECRET`, bound to the signed-in user and a workspace they manage, expiring in 10 minutes, single use (nonce stored in Redis for 10 minutes); installation access proven with the installer's user token, which is never stored.
- **Tokens and keys:** App private key and secrets only in environment variables; installation tokens live for one invocation; nothing GitHub-issued is logged (`captureError` scrubs `authorization` headers).
- **Data minimization:** NFR-3; titles capped at 256; commit messages reduced to the first line.
- **Outbound content:** pull request comments and published ADRs are built by pure functions with tests asserting no rationale (comments), no private source names, and no names when names are off.
- **Automations:** data-only rules validated on save and on run; actions go through the same services and checks; no outbound HTTP; depth, rate and failure limits (NFR-10).
- **Markdown:** descriptions and comments render with the existing sanitized `Markdown` component.
- **Search:** TASK and PROJECT branches join the searcher's memberships.
- **Rate limits:** NFR-9 budgets with `createRateLimitGuard`.
- **Export and erasure:** row 11 (FR-80).

## Performance

- `task.list`: one indexed query (`workspaceId, status, position` or the filter's index), 50 rows plus counts per group with one `groupBy`; target under 300 ms p95 with 5,000 tasks.
- `task.board`: at most 500 cards with the fields cards need, decisions' numbers and link states joined in two batched queries.
- `delivery.forDecision`: three parallel indexed queries; `delivery.chips`: one `groupBy` for up to 100 decisions.
- `cycle.report`: open cycles compute from at most a few hundred tasks and their cycle `TaskEvent` rows; completed cycles read the frozen JSON.
- Webhook: one delivery insert, one connection lookup, a handful of upserts; target under 1 s p95; no GitHub API call in the webhook path.
- Seeded timing tests (rows 2, 5, 6, 7): 5,000 tasks, a board of 500, a cycle of 300 tasks, 100 webhook deliveries; 20 calls per endpoint; assert p95 in CI.

## Alternatives considered

- **Tasks as H4 database rows.** A "Tasks" database per workspace would reuse properties and views, but tasks need keys, numbering, GitHub matching, cycle accounting and decision delivery that a generic `jsonb` row cannot index or validate well. Rejected; a "Task" property in databases is on the January list.
- **Delivery as a stored counter on decisions.** Faster chips, but counters drift; the grouped count is cheap at this scale and `deliveredAt` stores the only state that needs history.
- **Linking by GitHub Projects or issue sync.** Two-way sync doubles the model and the failure modes; Commons links and reads.
- **Octokit.** Convenient but large and unnecessary for nine endpoints; `fetch` with a typed wrapper is testable with a fake.
- **QStash for rule runs or cycle transitions.** Rejected (outbox section); cycle transitions are minute-tolerant and the 10-minute sweep suffices.
- **Rules as JavaScript expressions.** Rejected for safety; a fixed vocabulary is enough for the templates and keeps rules reviewable.
- **Per-team cycles.** No teams in H5 (PRD decision).
- **Storing pull request bodies to re-scan later.** Rejected (minimization); edits arrive as `edited` events.

## Test plan

| Requirement | Suite | Test |
| --- | --- | --- |
| Keys, follow-ups, rule summary, GitHub URLs, ADR, why comment, cycle windows, conditions | unit (`lib/work/*.test.ts`, `server/automation/conditions.test.ts`) | Prefix proposal and validation; key finding with aliases and boundaries; closing keywords in all forms; branch names; follow-up line parsing per marker; URL parsing; rule summaries; ADR snapshots per decision type, YAML escaping, names off; why comment never contains rationale or names; cycle windows across DST; condition matching |
| Live kinds and rules | node (`server/live/live.test.mjs`, `rules.paths.test.mjs`, extended in row 1) | New kinds validate with `i` and `j`; every path named in the new rules exists; rule and GitHub notices carry no `by` |
| FR-2, FR-4, FR-23, FR-71, FR-76, FR-79, NFR-1, NFR-7, NFR-11 | real database (`server/api/work.integration.test.mjs`, row 1) | Decision number backfill on the seed and next numbers; task numbering under concurrency (20 parallel creates, no gaps or duplicates); `applyTaskChanges` timestamps and history; `recomputeDelivery` sets and clears `deliveredAt` once; work events written in the transaction and processed once with two concurrent processors; leaving a workspace unassigns open tasks |
| FR-1 to FR-13 | real database (`task.integration.test.mjs`) and Vitest (`components/work/tasks/*.test.tsx`) | Create in each context; prefix change and aliases; filters, grouping, sorts and cursor; saved views; My tasks merges action items and respects private pages; delete rules; assignment, mention and due notifications once each (fixed clock, zones); Needs you; search by key and alias; seeded 5,000-task timing |
| FR-14 to FR-16 | real database (`task-comment.integration.test.mjs`) and Vitest (`components/work/task/*.test.tsx`) | Comment lifecycle and permissions; TASK_COMMENT dedupe; history lines for every field, rule and GitHub actor |
| FR-17 to FR-28, FR-34 | real database (`delivery.integration.test.mjs`) | Follow-up candidates and idempotent creation; banner rules; Delivery counts; chips in one query; Delivered and notification once, cleared on reopen; decided-no-plan filter; move to replacement; convert action items (idempotent, private-page warning, task chip written through `editPageDoc`); tick and untick both ways without loops; tasks from messages and comments with private sources |
| FR-29 to FR-37 | real database (`project.integration.test.mjs`) and Vitest (`components/work/board/*.test.tsx`) | Project limits, decisions, completion choices, deletion; board grouping and moves; fractional ordering with concurrent moves; keyboard pick-up announcements; 500-card timing |
| FR-38 to FR-46 | real database (`cycle.integration.test.mjs`, fixed clock) | Turn on creates three cycles; sweep completes, rolls over, starts, snapshots, catches up after missed runs, is idempotent; settings change rebuilds upcoming; report numbers including decision throughput and median lead time; frozen report unchanged after later moves; turn off |
| FR-47 to FR-55, NFR-2, NFR-3, NFR-12 | real database (`github.integration.test.mjs`) with the fake client and signed fixtures in `server/github/fixtures/*.json` | Not configured → 503 and manual links work; connect with valid and forged state, wrong user, installation not in the user's list; signature valid, invalid, missing; duplicate delivery; 5 MB cap; PR keys in title, branch and body; decision URLs; closing flags; state transitions; key removed; push commits; issues; uninstall and repository removal; author matching via `OAuthAccount`; no body text in any table; webhook timing |
| FR-56 to FR-60 | real database (`why.integration.test.mjs`) | Lookup by PR URL, issue URL, commit URL, SHA prefix, merge SHA; other workspaces never returned; commit resolved through `pullsForCommit` (fake) and cached; comment created once, updated on change at most once a minute, unlinked text, never when off |
| FR-61 to FR-70, NFR-10 | real database (`automation.integration.test.mjs`) | Each trigger produces runs; conditions per trigger; each action; once per event under repeated processing; depth limit with two mutually triggering rules; hourly cap; auto-off after 5 failures with notification; references to removed members and archived channels fail with reasons; attribution in history and notices; templates |
| FR-72 to FR-75 | real database (`adr.integration.test.mjs`) and Vitest (`lib/work/adr.test.ts`) | Download one; zip contents and index; filters; relative links between files; publish with the fake client (one commit under the folder only, branch reuse, open PR reuse), permission message without write access, one at a time |
| FR-80 | `account.integration.test.mjs` (row 11) | Export contents; erasure keeps tasks, comments and projects as "Former member", unassigns, rewrites mentions, history labels, GitHub links lose the member match |
| F1 to F16, FR-78, NFR-6 | Playwright (`e2e/work/<area>.spec.ts`, one per row) | Each flow end to end with two members; second context updates live (including after a signed webhook POSTed by the test and a rule run); phone width |
| NFR-5 | `e2e/a11y.spec.ts` (row 11) | Tasks list and board, task page, form, My tasks, decision Delivery, projects, cycle report with tables, GitHub settings, Why lookup, automations builder and log, ADR dialogs, light and dark: 0 violations; a keyboard-only flow creates a task, moves it on the board and changes its status |
| FR-81 | Vitest (features and roadmap tests) | Features describe H5, Roadmap shows H5 shipped, Changelog entry at release |

Row 1 adds the script `test:work-api` (`node --test --test-concurrency=1 "server/api/{work,task,task-comment,delivery,project,cycle,github,why,automation,adr}.integration.test.mjs"`) and its step in `.github/workflows/ci.yml`, and creates each suite file with a `test.todo` so the script runs before the owning row fills it. CI runs without any GitHub App variable; GitHub suites use `setGitHubClientForTests` and a test webhook secret set inside the test process.

## Rollout

1. **Merge into `dev`:** row 1 first (after H4 row 1; migration with the decision-number backfill, validators, outbox, numbering, delivery, stubs, rules, slots; the only visible change is "Decision 7" data, shown once row 10 merges). Rows 2 to 10 in any order as their checks pass; row 2 is the one to merge first when possible, because rows 3 to 9 show their UI inside the task form, list and page. Row 11 last.
2. **Setup by the author** (all optional: without it GitHub features explain they are not set up, and everything else works):
   - **Create the GitHub App** (github.com → your profile → Settings → Developer settings → GitHub Apps → **New GitHub App**):
     - **GitHub App name:** "Commons by Layconnn" (any unique name); **Homepage URL:** `https://collab-platform-web.vercel.app`.
     - **Callback URL:** `https://collab-platform-web.vercel.app/api/github/setup`. Tick **Request user authorization (OAuth) during installation** (this also sends installers back to the callback URL). Leave **Expire user authorization tokens** ticked (Commons uses the token once).
     - **Setup URL:** greyed out once the box above is ticked (GitHub uses the callback URL); if it is editable, set it to the same URL and tick **Redirect on update**.
     - **Webhook:** tick **Active**; **Webhook URL** `https://collab-platform-web.vercel.app/api/github/webhook`; **Webhook secret**: generate one with `openssl rand -hex 32` and keep it for `GITHUB_WEBHOOK_SECRET`.
     - **Repository permissions:** Metadata **Read-only** (required), Pull requests **Read and write** (links and "Why is this here?" comments), Issues **Read and write** (issue links; comments on pull requests use the issues API), Contents **Read and write** (push events and ADR publishing; choose Read-only to keep ADR publishing off). No account or organization permissions.
     - **Subscribe to events:** **Pull request**, **Push**, **Issues** (installation events are always sent).
     - **Where can this GitHub App be installed?** **Any account** (so test teams can install it on their organizations); "Only on this account" is fine while testing alone.
     - **Create GitHub App**, then on its page: note the **App ID**, the **Client ID** and the slug (the last part of `https://github.com/apps/<slug>`); **Generate a new client secret**; **Generate a private key** (downloads a `.pem`).
   - **Add six environment variables in Vercel** (project collab-platform-web → Settings → Environment Variables, **Production**; add them to Preview too only if a preview should talk to GitHub, keeping in mind the webhook URL points at production):
     - `GITHUB_APP_ID` = the App ID (a number)
     - `GITHUB_APP_SLUG` = the slug
     - `GITHUB_APP_CLIENT_ID` = the App's Client ID (not the H1 sign-in app's `GITHUB_CLIENT_ID`)
     - `GITHUB_APP_CLIENT_SECRET` = the client secret just generated
     - `GITHUB_APP_PRIVATE_KEY` = the whole contents of the `.pem` file (Vercel keeps the line breaks; `\n` escapes also work)
     - `GITHUB_WEBHOOK_SECRET` = the webhook secret
     - Redeploy. `NEXT_PUBLIC_APP_URL` must already be the production origin (it is, for QStash); decision links in pull requests are matched against it.
   - **Leave unchanged:** `GITHUB_CLIENT_ID` and `GITHUB_CLIENT_SECRET` (H1 sign-in). The work sweep reuses the `DIGEST_RUN_SECRET` repository secret and production URL already used by `realtime-sweep.yml`. Ably, Redis and Neon need nothing new.
   - **Check it:** Workspace settings → GitHub → **Connect GitHub**, install on a repository, open a pull request titled with a task key, and confirm the link appears; the App's **Advanced** tab on GitHub lists recent deliveries and lets you redeliver.
3. **Release (author's go):** `migrate-production.yml` runs `20270102_work` (after `20270101_knowledge`) with approval, then the deploy. Changelog entry: "Work: tasks that know their decision, projects and boards, cycles with decision throughput, GitHub links and "Why is this here?", automations and ADR export".
4. **Backing out:** the migration is additive (the decision numbers are harmless if unused); UI rows can be reverted independently; the work sweep workflow can be disabled; removing `GITHUB_WEBHOOK_SECRET` stops webhook processing at once (503); setting `HOURLY_ACTIONS` to 0 in `lib/work/limits.ts` pauses every automation.

## Delivery plan

Row 1 merges first; rows 2 to 10 are built in parallel, each in its own worktree and branch, and merged one at a time when all checks pass (rebasing on the slot-list lines); row 11 last. One issue per row. Every row's pull request states its live rule and includes a two-context Playwright check (live updates by default).

| # | Pull request | Owns | Covers | Tests | Live rule |
| --- | --- | --- | --- | --- | --- |
| 1 | `Commons: Work: data, validators, work events, numbering, delivery, stub routers, live rules and slots (H5 FR-2, FR-4, FR-23, FR-71, FR-76 to FR-79)` | `prisma/schema.prisma`, migration `20270102_work` (with the decision-number backfill and hand-written SQL); `packages/validators/src/task.ts`, `project.ts`, `cycle.ts`, `github.ts`, `automation.ts`, `adr.ts`, `why.ts` (inputs and output types), edits to `live.ts` (kinds, `i`, `j`), `search.ts` (`TASK`, `PROJECT`), `decision.ts` (`decided-no-plan`), `saved-view` page `TASKS`, `index.ts`; `server/env.ts` (the six GitHub App variables, optional); `apps/commons/package.json` (`fflate`, `test:work-api`) and the lockfile; `.github/workflows/ci.yml` step; `.github/workflows/work-sweep.yml`; `lib/work/keys.ts`, `followups.ts`, `limits.ts`, `labels.ts`, `statuses.ts`, `plain.ts`, `github-urls.ts`, `rule-summary.ts`; `server/work/numbering.ts`, `delivery.ts`, `work.access.ts`, `task-write.ts`, `events.ts`, `work-membership.ts` (and its calls in `workspace.service.ts`), `sweep.ts`; `server/github/config.ts`, `client.ts`, `fake-client.ts`; route `app/api/work/sweep`; `github.status` (complete); `decision.service.ts` (number on create; DECISION_FINALIZED and DECISION_SUPERSEDED work events); the `afterActionItemsDerived` call in H4's `server/pages/derive.ts` and the `taskId` attribute on H4's task item in `lib/pages/schema/*`; `notification.service.ts` (work event types and planner slots), the `automation_post` system action in H3's `SystemMetadata`, `notification.preferences.ts` (`ABOUT_YOU` additions), notification links in `NotificationDropdown.tsx`, `NeedKind` `TASK` and `NeedItem.taskId` in `home.service.ts` with its slot list; `RecentActivity.tsx` sentences; `server/live/fromActivity.ts`, `lib/live/rules.ts`; every new router as a stub with final inputs and `root.ts` registrations; every cross-row stub (Client); the route shells, `TaskView.tsx` and `TasksPage.tsx`; every slot list in the Slots table | FR-2 (numbering and keys library), FR-4 (`applyTaskChanges`), FR-23 (`recomputeDelivery`), FR-71, FR-76 (mappings), FR-77 (types and preferences), FR-78 (kinds and rules), FR-79, NFR-1, NFR-7, NFR-8, NFR-11, NFR-13 | Vitest `lib/work/*.test.ts`; node `server/live/live.test.mjs`, `rules.paths.test.mjs`; real DB `work.integration.test.mjs`; empty suite files for rows 2 to 10 | Adds every kind, mapping and rule above; asserts rule and GitHub notices carry no `by` |
| 2 | `Commons: Tasks: create, edit, list, My tasks, keys, notifications, Needs you, search and Cmd-K (H5 FR-1 to FR-13)` | `server/services/task.service.ts`, `task.query.ts`, `task.router.ts` (all but `move`, `board`); `server/services/work-notifications/assigned.ts`, `due.ts`; `server/services/home.task-needs.ts`; `tasksDue` sweep step; `components/work/tasks/*`; `hooks/useTask.ts`; the Tasks page and My tasks routes; the TASK branch in `search.service.ts` and its rendering in `SearchPage.tsx`; tasks in `commandItems.ts`; saved views page `TASKS`; slot lines: navigation "Tasks" and "My tasks", `PrefixSetting`, `TaskRail`, `TaskNeedActions`, `taskNeeds`, planners, command items, search branch | FR-1 to FR-13, FR-76 (task events) | `task.integration.test.mjs` (with the 5,000-task timing); Vitest `components/work/tasks/*.test.tsx`; Playwright `e2e/work/tasks.spec.ts` | `task.changed` (w, i, x, j), `tasks.mine` for assignees; lists, My tasks and Needs you refetch |
| 3 | `Commons: Task page: description, comments, mentions and history (H5 FR-14 to FR-16)` | `components/work/TaskView.tsx` (owns after row 1), `components/work/task/*`; `server/services/task-comment.service.ts` (with `createAsRule`), `task-comment.router.ts`; `task.history`; `server/services/work-notifications/comments.ts`, `mentions.ts`; slot line: `TaskActivity` | FR-14 to FR-16, FR-12 (descriptions and comments) | `task-comment.integration.test.mjs`; Vitest `components/work/task/*.test.tsx`; Playwright `e2e/work/task-page.spec.ts` | `task.comments` (i); history refetches on `task.changed` |
| 4 | `Commons: Decision delivery: tasks from follow-ups, action items, messages and comments, the Delivery section, chips and Delivered (H5 FR-17 to FR-28)` | `server/services/delivery.service.ts`, `delivery.router.ts`; `mirrorTaskToActionItem`, `afterActionItemsDerived`; `server/services/work-notifications/delivered.ts`; `components/work/delivery/*`; slot lines: decision record (chip, actions, banner, Delivery), decision list, timeline and Home chips, `CreateTaskAction` in message and comment menus, `ConvertToTask` in H4's meeting panel and My action items (after H4 row 11), `decided-no-plan` filter, planner, `task-write.ts` hook | FR-17 to FR-28, FR-60 (Delivery lists links), FR-76 (delivered event) | `delivery.integration.test.mjs`; Vitest `components/work/delivery/*.test.tsx`; Playwright `e2e/work/delivery.spec.ts` (finish the last task in one context, Delivered appears in the other) | `task.changed` with `x` refreshes `delivery.forDecision` and chips; DECISION_DELIVERED → `decision.edited`; ticks arrive on H4's doc channel |
| 5 | `Commons: Projects and boards: projects, project pages, board view, drag and keyboard moves (H5 FR-29 to FR-37)` | `server/services/project.service.ts`, `project.router.ts`; `task.move`, `task.board`; `components/work/projects/*`, `components/work/board/*`; Projects routes; the PROJECT branch in `search.service.ts`; slot lines: navigation "Projects", `Board` view switch, `ProjectField`, command items, search branch | FR-29 to FR-37, FR-76 (project events) | `project.integration.test.mjs` (with the 500-card timing); Vitest `components/work/board/*.test.tsx`, `components/work/projects/*.test.tsx`; Playwright `e2e/work/projects.spec.ts` (drag in one context, card moves in the other; keyboard-only move) | `project.changed` (w, j); board moves via `task.changed` |
| 6 | `Commons: Cycles: settings, automatic cycles, roll-over, snapshots and reports with decision throughput (H5 FR-38 to FR-46)` | `server/work/cycles.ts`, `cycle-report.ts`; `server/services/cycle.service.ts`, `cycle.router.ts`; `runCycles` sweep step; `components/work/cycles/*`; Cycles routes; slot lines: navigation "Cycles", `CycleSettings`, `CycleField` | FR-38 to FR-46, FR-76 (cycle events), FR-63 (CYCLE_ENDED event) | `cycle.integration.test.mjs` (fixed clock, 300-task report timing); Vitest `server/work/cycles.test.ts`, `components/work/cycles/*.test.tsx`; Playwright `e2e/work/cycles.spec.ts` (sweep invoked through the route with the test secret) | `cycle.changed` (w) from settings and the sweep; carried-over tasks via `task.changed` |
| 7 | `Commons: GitHub: App connection, verified webhooks, links from task keys and decision links, manual links and authors (H5 FR-47 to FR-55)` | `server/github/app-client.ts`, `webhook.ts`, `signature.ts`, `state.ts`, `links.ts`, `authors.ts`, `fixtures/*`; routes `app/api/github/setup`, `app/api/github/webhook`; `server/services/github.service.ts`, `github.router.ts` (all but `status`); `components/work/github/*`; GitHub settings route; slot lines: settings link, `GitHubLinks`, `CopyBranchName`, PR badge on `TaskCard` | FR-47 to FR-55, FR-76 (GitHub events), NFR-2, NFR-3, NFR-12 | `github.integration.test.mjs` (fake client, signed fixtures, webhook timing); Vitest `server/github/*.test.ts`, `components/work/github/*.test.tsx`; Playwright `e2e/work/github.spec.ts` (test POSTs a signed delivery; link appears live) | `github.changed` (w, i, x); PR events as work events |
| 8 | `Commons: Why is this here?: the Why panel, lookup by pull request, issue or commit, and pull request comments (H5 FR-56 to FR-59)` | `server/services/why.service.ts`, `why.router.ts`; `whyCommentHandler`; `lib/work/why-comment.ts`; `components/work/why/*`; Why route; slot lines: navigation "Why is this here?", `WhyPanel`, `WhyCommandItem`, handler | FR-56 to FR-59 | `why.integration.test.mjs`; Vitest `lib/work/why-comment.test.ts`, `components/work/why/*.test.tsx`; Playwright `e2e/work/why.spec.ts` | `why.forTask` follows `task.changed`, `github.changed` and decision kinds |
| 9 | `Commons: Automations: rules, builder, templates, run log and safety limits (H5 FR-61 to FR-70)` | `server/automation/engine.ts`, `conditions.ts`, `actions.ts`; `server/services/automation.service.ts`, `automation.router.ts`; `overdueEvents` sweep step; `server/services/work-notifications/automation.ts`; `lib/work/automation-templates.ts`; `components/work/automations/*`; Automations route; slot lines: navigation "Automations", handler, planner, the "turn on PR templates" offer in `GitHubSettings` (one line) | FR-61 to FR-70, FR-63 (TASK_OVERDUE), FR-76 (automation events), NFR-10 | `automation.integration.test.mjs`; Vitest `server/automation/conditions.test.ts`, `components/work/automations/*.test.tsx`; Playwright `e2e/work/automations.spec.ts` (a rule's change appears in a second context with the rule as actor) | `automation.changed` (w); rule changes arrive through the target kinds without `by` |
| 10 | `Commons: ADR export: decision numbers, Download as ADR, zip export and publish to GitHub (H5 FR-71 to FR-75)` | `lib/work/adr.ts`; `server/services/adr.service.ts`, `adr.router.ts`; routes `app/api/decisions/[decisionId]/adr`, `app/api/workspaces/[workspaceId]/adr`; `server/github/publish.ts` (`publishFiles` through the installation token helper that row 7's `app-client.ts` exports; the fake client records calls); `components/work/adr/*`; "decision 7" in `commandItems.ts`; slot lines: `DecisionNumber`, `DownloadAdrItem`, "Export ADRs" | FR-71 (display and Cmd-K), FR-72 to FR-75 | `adr.integration.test.mjs`; Vitest `lib/work/adr.test.ts` (snapshots per type); Playwright `e2e/work/adr.spec.ts` | Publishing updates the connection (`github.changed`); exports are downloads |
| 11 | `Commons: Work: export, erasure, landing pages and canvas boards (H5 FR-80, FR-81)` | `account.service.ts` export and erasure for H5 data (mention rewriting in descriptions and comments); `app/(marketing)/features`, `roadmap` (H5 shipped, H6 next), `changelog` at release; `e2e/a11y.spec.ts` additions; `docs/how-to-do-devops.md` (GitHub App setup and redelivery, work sweep, automation pause lever); `docs/DEVELOPMENT.md` (testing GitHub locally with a second App and a tunnel); canvas Built boards (tasks list and board, task page, decision Delivery, project, cycle report, GitHub settings, Why lookup, automations; desktop, tablet, phone × light and dark) | FR-80, FR-81, NFR-5 | `account.integration.test.mjs`; Vitest features and roadmap tests; a11y spec | Export and erasure emit the existing `profile.changed` and `membership.removed` notices; rewritten tasks emit `task.changed` |

## January list

Refinements deliberately left out so H5 fits the deadline:

- Labels, sub-tasks, task relations (blocks, duplicates, related), task templates and recurring tasks.
- Attachments on tasks (H1 uploads gain a task target), "Remind me" on tasks (H3 reminders gain a task target), Saved tasks.
- A triage inbox and `/task` slash command in channels and messages (H3 grammar for "by Friday").
- Project milestones, project status updates with health, roadmap and timeline views, project templates.
- A "Task" property in H4 databases and a tasks view inside pages.
- Cycle goals ("deliver these two decisions"), cycle capacity by estimate, cooldown weeks.
- Automation dry runs ("test on the last 20 events"), scheduled triggers ("every Monday"), more actions (set due date, add a reviewer), outgoing webhooks.
- GitHub: periodic re-sync of open links, check runs status on links, deployments ("shipped to production" as delivery), issue import as tasks, a browser extension that answers "Why is this here?" from GitHub's blame view, GitHub Enterprise Server.
- ADR import from an existing `docs/adr` folder, and keeping published ADRs in sync on every decision change (a rule action).
- GitLab, Linear and Jira import; Slack-style chat integrations.
- AI: draft tasks from a decision, summarize a cycle, suggest the decision a task serves (H6).
