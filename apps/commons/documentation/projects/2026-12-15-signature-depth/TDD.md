# TDD: Signature depth (Horizon 2)

Status: approved for build 2026-12-29 (proposals accepted under the author's delegation). Issues are created per Delivery plan row.

## Context

- [PRD](./PRD.md) and [FRD](./FRD.md), approved for build 2026-12-29. Deadline: H2 to H7 by 3 January 2027, so H2 is built in about a day by parallel agents. The design is shaped for that: **row 1 lands every schema, validator and server field change**, then rows 2 to 8 each own separate services, routers and components and can be built at the same time.
- **Code involved:**
  - `prisma/schema.prisma`: `Decision` (question, outcome, rationale, alternatives, followUp, status, reviewRule, version, revisions, supersession), `DecisionRevision` (a full snapshot per version), `DecisionReview` with `DecisionReviewState` (PENDING, APPROVED, OBJECTED, WITHDRAWN), `Comment`, `ActivityEvent` with `ActivityKind` and `ActivitySubjectType`, `NotificationType`, `UserPreference` (digest time zone).
  - `prisma/migrations/20261123_search_indexes/migration.sql`: `Decision.searchVector` is a **generated column** over question (A), outcome and rationale (B), alternatives and followUp (C). Generated columns can't be altered, so including template text means dropping and re-adding the column and its GIN index in the H2 migration.
  - `server/services/decision.service.ts` (`create`, `edit`, `finalize`, `supersede`, `listByWorkspace`; `lockDecision`, `requireMutationMember`, revisions written per change), `server/services/decision-review.service.ts` (`summarizeReviews`, `applyRule`, `resetReviewsAfterEdit`, `reviewGate`), `server/services/activity.service.ts` (`recordActivity`, written in the same transaction), `server/services/home.service.ts` (`NeedKind`, `rankNeeds`, `workspacePulse`, `recentDecisions`), `server/services/notification.service.ts` (`NotificationEvent` union, `planNotificationDeliveries`), `server/services/search.service.ts`, `server/services/digest/digest.service.ts` (`buildDigest`) and `digest.email.ts`, `server/services/account.service.ts` (`exportData`, `eraseClosedAccounts`), `server/services/workspace.permissions.ts`.
  - Routers in `server/api/routers/*.router.ts`, joined in `server/api/root.ts`, each procedure behind `limited(routeKey, n)` and `execute(...)`.
  - Validators in `packages/validators/src/decision.ts`, `comment.ts`, `home.ts`, `live.ts` (`LIVE_KINDS`).
  - Live updates: `server/live/fromActivity.ts` maps every `ActivityKind` to a `LiveKind`; `lib/live/rules.ts` maps a `LiveKind` to the queries it refreshes (`decision` target list covers `decision.getById`, `decision.listByWorkspace`, `home.needsYou`, `search.query`, the pulse).
  - Client: `app/(workspace)/workspace/[workspaceId]/decisions/layout.tsx` (the `DecisionRail` list beside the record), `decisions/[decisionId]/page.tsx` (the record page, one client component), `components/decision/*` (`CreateDecisionForm`, `decisionFields`, `DecisionReviews`, `ReplacementHistory`, `SupersedeDecisionDialog`), `components/comment/CommentList.tsx` (`CommentThread` and its menu), `components/home/HomePage.tsx`, `components/workspace/WorkspaceNavigation.tsx` (sidebar items), `components/discussion/DiscussionsPage` list.
  - Scheduler: `.github/workflows/daily-digest.yml` runs hourly (`0 * * * *`) and POSTs `app/api/digest/run/route.ts` with `DIGEST_RUN_SECRET`, checked by `server/utils/scheduler-auth.ts`.
- **Facts the design rests on:**
  - Decisions are created only from a discussion today (`sourceDiscussionId` required); there is no `ownerId`.
  - Every decision change writes a full `DecisionRevision` snapshot and bumps `version` with an optimistic `expectedVersion` check.
  - Every activity event becomes a live notice automatically, so new kinds need a `KIND` entry and a rule.
  - Comments have no kind or question state.

## Design overview

H2 adds structure to the decision and a few small entities around it, all reached through the existing patterns (service + router + validators + activity event + live rule):

- **Decision gains columns** for type, template fields (JSON), a plain `templateText` (maintained by the service, for search), options matrix (JSON), confidence, reversibility, owner, revisit and outcome review dates, and the promoted source (comment id and quote).
- **New tables:** `DecisionAssumption`, `DecisionDissent` (+ `DecisionDissentRevision`), `DecisionLink`, `DecisionRevisit`, `DecisionOutcome`, `SavedView`, and `CommentQuestion` (one row per question, so comments stay unchanged).
- **One reminder job** (`server/services/decision-reminders.service.ts`) runs from the existing hourly workflow and writes REVISIT_DUE and OUTCOME_REVIEW_DUE notifications exactly once, keyed by decision and date.
- **Read models** for the timeline, health and graph live in one service (`decision-insights.service.ts`) with indexed queries; the graph is laid out in the browser by a small deterministic layered layout in `lib/decision-graph/layout.ts`, rendered as plain SVG.
- **Filters are one codec** (`lib/decision-filters.ts`): parse and serialize `type`, `owner`, `status`, `confidence`, `health` to and from the address. The decision list, timeline, graph and saved views all use it, so a saved view is just a page path plus a query string.

### Why plain SVG and a layered layout for the graph

Decision links are sparse, directed (depends on, replaces) and few per node. A layered (Sugiyama-style, simplified) layout reads like a dependency diagram: dependencies sit left of what needs them, replacements flow left to right, and the same data always gives the same picture, which makes screenshots, tests and live updates stable. It is about 150 lines in-repo: rank by longest path over DEPENDS_ON and REPLACES edges (cycles are refused on write, supersession is linear), order nodes within a rank by the barycentre of their neighbours (two sweeps), place on a grid, and draw RELATES_TO and CONFLICTS_WITH as curved edges. Force-directed libraries (d3-force, cytoscape, React Flow) add 40 to 300 KB, animate into a different picture each load, and need extra work for keyboard access. SVG gives native focus, `<title>` labels and CSS theming for free; pan and zoom are a `viewBox` transform with buttons and pointer gestures.

## Data model

One additive migration, `20261230_signature_depth`:

```prisma
enum DecisionType { GENERAL ADR RFC PRODUCT POLICY INCIDENT }
enum DecisionConfidence { LOW MEDIUM HIGH }
enum DecisionReversibility { EASY COSTLY ONE_WAY }
enum AssumptionState { HOLDING FAILED }
enum DecisionLinkType { DEPENDS_ON CONFLICTS_WITH RELATES_TO }
enum OutcomeResult { WORKED PARTLY DID_NOT_WORK TOO_EARLY }
enum SavedViewPage { DECISIONS TIMELINE GRAPH DISCUSSIONS }

// DecisionReviewState gains DISAGREE_COMMIT.
// NotificationType gains REVISIT_DUE, OUTCOME_REVIEW_DUE, QUESTION_ANSWERED, DISSENT_ADDED.
// ActivitySubjectType gains QUESTION.
// ActivityKind gains DECISION_PROMOTED_FROM_COMMENT, QUESTION_ASKED, QUESTION_ANSWERED,
//   QUESTION_REOPENED, DECISION_DISSENT_RECORDED, DECISION_DISSENT_EDITED,
//   DECISION_DISSENT_WITHDRAWN, DECISION_LINKED, DECISION_UNLINKED,
//   DECISION_REVISITED, DECISION_OUTCOME_REVIEWED, DECISION_DETAILS_CHANGED.

model Decision {
  // ...existing fields
  type              DecisionType           @default(GENERAL)
  templateFields    Json?                  // { [key]: string } for the type's keys (FRD, States and copy)
  templateText      String?                // template values joined, for search; written by the service
  optionsMatrix     Json?                  // { criteria: [{id,label,weight}], options: [{id,label,scores:{[criterionId]:n}}], chosenOptionId }
  confidence        DecisionConfidence?
  reversibility     DecisionReversibility?
  ownerId           String?
  revisitAt         DateTime?              // a date; stored at 00:00 UTC of the chosen day
  outcomeReviewAt   DateTime?
  sourceCommentId   String?
  sourceQuote       String?                // up to 1,000 characters, kept when the comment changes
  owner             User?    @relation("DecisionOwner", fields: [ownerId], references: [id], onDelete: SetNull)
  sourceComment     Comment? @relation(fields: [sourceCommentId], references: [id], onDelete: SetNull)
  assumptions       DecisionAssumption[]
  dissents          DecisionDissent[]
  linksFrom         DecisionLink[] @relation("LinkFrom")
  linksTo           DecisionLink[] @relation("LinkTo")
  revisits          DecisionRevisit[]
  outcomes          DecisionOutcome[]

  @@index([workspaceId, revisitAt])
  @@index([workspaceId, outcomeReviewAt])
  @@index([workspaceId, type, status])
  @@index([ownerId])
  @@index([sourceCommentId])
}

model DecisionAssumption {
  id String @id @default(cuid())
  workspaceId String
  decisionId  String
  position    Int
  text        String          // 1 to 300
  state       AssumptionState @default(HOLDING)
  note        String?
  checkedAt   DateTime?
  decision    Decision @relation(fields: [workspaceId, decisionId], references: [workspaceId, id], onDelete: Cascade)
  @@index([workspaceId, state])
  @@index([decisionId, position])
}

model DecisionDissent {
  id String @id @default(cuid())
  workspaceId String
  decisionId  String
  authorId    String?
  authorLabel String
  body        String
  editCount   Int       @default(0)
  withdrawnAt DateTime?
  createdAt   DateTime  @default(now())
  updatedAt   DateTime  @updatedAt
  revisions   DecisionDissentRevision[]
  @@unique([decisionId, authorId])
}

model DecisionDissentRevision {
  id String @id @default(cuid())
  dissentId String
  body      String
  createdAt DateTime @default(now())
}

model DecisionLink {
  id String @id @default(cuid())
  workspaceId  String
  fromId       String
  toId         String
  type         DecisionLinkType
  createdById  String?
  createdByLabel String
  createdAt    DateTime @default(now())
  from Decision @relation("LinkFrom", fields: [workspaceId, fromId], references: [workspaceId, id], onDelete: Cascade)
  to   Decision @relation("LinkTo",   fields: [workspaceId, toId],   references: [workspaceId, id], onDelete: Cascade)
  @@unique([fromId, toId, type])
  @@index([workspaceId])
  @@index([toId])
}

model DecisionRevisit {
  id String @id @default(cuid())
  workspaceId String
  decisionId  String
  actorId     String?
  actorLabel  String
  dueAt       DateTime?   // the revisit date this answered
  nextAt      DateTime?
  choice      String      // KEEP_NEXT | KEEP_DONE | SUPERSEDE
  assumptions Json        // [{id, text, state, note}] snapshot
  createdAt   DateTime @default(now())
  @@index([decisionId, createdAt])
}

model DecisionOutcome {
  id String @id @default(cuid())
  workspaceId String
  decisionId  String
  actorId     String?
  actorLabel  String
  result      OutcomeResult
  learning    String?
  nextStep    String      // KEEP | REVISIT | SUPERSEDE
  nextAt      DateTime?
  createdAt   DateTime @default(now())
  @@index([decisionId, createdAt])
}

model CommentQuestion {
  id String @id @default(cuid())
  workspaceId  String
  discussionId String
  commentId    String   @unique
  askerId      String?
  answeredAt   DateTime?
  answerCommentId  String?
  answerDecisionId String?
  createdAt    DateTime @default(now())
  @@index([workspaceId, answeredAt])
  @@index([discussionId, answeredAt])
}

model SavedView {
  id String @id @default(cuid())
  userId      String
  workspaceId String
  name        String          // 1 to 60
  page        SavedViewPage
  query       String          // serialized by lib/decision-filters.ts, at most 500 characters
  position    Int
  createdAt   DateTime @default(now())
  updatedAt   DateTime @updatedAt
  @@index([userId, workspaceId, position])
}
```

- **Backfill in the migration:** `UPDATE "Decision" SET "ownerId" = "createdById"` where the creator is still a member of the workspace; finalized decisions get no outcome review date (only decisions finalized after the release get the 90-day default, so nobody is flooded with reminders).
- **Search:** drop and re-add `Decision.searchVector` adding `coalesce("templateText", '')` at weight B, and recreate `Decision_searchVector_idx`.
- **Hand-written CHECKs:** link `fromId <> toId`; dissent body length 10 to 2,000; DISAGREE_COMMIT needs a note (extends the existing objection CHECK).
- **Reminder idempotency:** notifications use the existing `dedupeKey`: `revisit:<decisionId>:<yyyy-mm-dd>` and `outcome:<decisionId>:<yyyy-mm-dd>`.
- **Member removal:** `withdrawReviewsForMember` is joined by clearing `ownerId` for that member's decisions in the workspace (same transaction).

## APIs

All procedures are `protectedProcedure` behind `limited()`, inputs from `@repo/validators`.

| Router (file) | Procedure | Row |
| --- | --- | --- |
| `decision` (`decision.router.ts`, existing) | `create` and `edit` accept `type`, `templateFields`, `optionsMatrix`, `confidence`, `reversibility`, `ownerId`, `revisitAt`, `outcomeReviewAt`, `sourceCommentId`, `sourceQuote`; `finalize` sets the default outcome review date; `listByWorkspace` accepts the filter codec's fields | 1 |
| `decisionDetails` (`decision-details.router.ts`) | `setAssumptions`, `setOwner`, `setDates`, `setBadges` (confidence, reversibility; allowed after finalization, unlike template fields) | 1 |
| `question` (`question.router.ts`) | `mark`, `answer`, `reopen`, `listByDiscussion`, `openCount` | 3 |
| `decisionReview` (existing) | `respond` accepts `DISAGREE_COMMIT` with `note` | 4 |
| `dissent` (`dissent.router.ts`) | `list`, `record`, `edit`, `withdraw`, `history` | 4 |
| `followThrough` (`follow-through.router.ts`) | `recordRevisit`, `recordOutcome`, `history` | 5 |
| `decisionLink` (`decision-link.router.ts`) | `list`, `add`, `remove`, `candidates` | 6 |
| `decisionInsights` (`decision-insights.router.ts`) | `timeline`, `health`, `graph`, `healthForHome` | 7 |
| `savedView` (`saved-view.router.ts`) | `list`, `create`, `rename`, `move`, `delete` | 8 |
| Route `app/api/decisions/reminders/route.ts` | POST, scheduler secret, runs `runDecisionReminders` | 5 |

## Background work and caching

- **Reminders:** `daily-digest.yml` gains a step before the digest call that POSTs `/api/decisions/reminders` with the same secret. `runDecisionReminders(now)` selects decisions with `revisitAt <= today` (owner's zone, via `zoneClock` from the digest runner) or `outcomeReviewAt <= today` and status DECIDED, not deleted, with an owner, in pages of 200, and plans notifications through `notificationService` with the dedupe keys above. Running twice is a no-op (NFR-6).
- **Needs you:** `home.service.ts` gains need kinds `REVISIT` and `OUTCOME_REVIEW` (read from decisions owned by the viewer with due dates, not from notifications, so recording the revisit clears them at once) and `QUESTION` (open questions the viewer asked older than 2 days with replies). `rankNeeds` puts REVISIT and OUTCOME_REVIEW after REVIEW_REQUESTED.
- **Digest:** `buildDigest` adds `revisitsDue` and `openQuestions` (up to 5 each); `digest.email.ts` renders them; an empty digest is still skipped.
- **No new cache.** Insights queries are indexed reads; the client relies on live notices to refetch.

## Live updates

- `server/live/fromActivity.ts`: map the new kinds. Promote, details, dissent, links, revisits and outcomes → `decision.edited` (with `x`), plus `decision.linked` for links so both ends refresh. Question kinds → new `question.changed` (with `d` and `c`).
- `packages/validators/src/live.ts`: add `question.changed`, `decision.linked`, `views.changed` (personal, via `server/live/personal.ts`).
- `lib/live/rules.ts`: the `decision` target list gains `decisionDetails.*`-backed reads (`dissent.list`, `followThrough.history`, `decisionLink.list`, `decisionInsights.timeline`, `decisionInsights.health`, `decisionInsights.graph`, `decisionInsights.healthForHome`); `question.changed` refreshes `question.listByDiscussion`, `question.openCount`, `comment.listByDiscussion`, `decisionInsights.health`, `home.pulse`, `home.needsYou`; `decision.linked` refreshes `decisionLink.list` and `decisionInsights.graph`; `views.changed` refreshes `savedView.list`.
- Row 1 adds all mappings and rules; later rows only add queries that the rules already name. Each row's Playwright test checks a second tab updates.

## Client

| Area | Files |
| --- | --- |
| Type picker, template fields, matrix, badges, owner, assumptions and dates on the form and record page | `components/decision/DecisionTypePicker.tsx`, `TemplateFields.tsx`, `OptionsMatrix.tsx`, `DecisionBadges.tsx`, `DecisionDetailsPanel.tsx`, `lib/decision-templates.ts` (type → fields, labels, required key; shared with the server validator) |
| Promote and questions | `components/comment/PromoteToDecision.tsx` (menu item and selection bar), `components/comment/QuestionControls.tsx`, `components/discussion/OpenQuestions.tsx`; the form reads `?fromComment=&quote=` |
| Dissent | `components/decision/DisagreeAndCommit.tsx` (inside `DecisionReviews`), `components/decision/DecisionDissent.tsx` |
| Revisit and outcome | `components/decision/RevisitDialog.tsx`, `OutcomeReview.tsx`, `FollowThroughHistory.tsx` |
| Links and graph | `components/decision/DecisionLinks.tsx`, `components/decision-graph/DecisionGraph.tsx`, `GraphList.tsx`, `lib/decision-graph/layout.ts`; route `decisions/graph/page.tsx` |
| Timeline and health | `components/decision-insights/Timeline.tsx`, `HealthBoard.tsx`, `HomeHealthCard.tsx`, `DecisionFiltersBar.tsx`; routes `decisions/timeline/page.tsx`, `decisions/health/page.tsx` |
| Saved views | `components/saved-views/SavedViewsNav.tsx`, `SaveViewButton.tsx` |

The record page (`decisions/[decisionId]/page.tsx`) is one client component; each row mounts its section with **one line** in a marked slot list that row 1 adds (`{/* H2 sections */}`), so parallel rows conflict only on adjacent single lines, resolved on rebase. The same applies to `CommentThread`'s menu (row 3), `WorkspaceNavigation` (rows 7 and 8) and `HomePage` (row 7).

Design follows `docs/DESIGN_SYSTEM.md` (dashboard layout, full width), the canvas tokens, light and dark, phone to desktop.

## Security and privacy

- Every mutation re-checks membership and the FRD Permissions table on the server via `workspace.permissions.ts` (new helpers `canSteward(role, decision, userId)`, `canAnswerQuestion`), added in row 1.
- `templateFields` and `optionsMatrix` are validated with strict Zod schemas (known keys only, lengths and ranges); the server recomputes matrix totals and never trusts client totals.
- Links are checked for same workspace inside the transaction with both decisions locked (`lockDecision`) to stop cycles racing; the cycle check is a recursive CTE over DEPENDS_ON from the target.
- Saved view queries are re-parsed by the codec on read; unknown keys dropped.
- Export: `exportData` adds dissent notes, questions asked, outcome reviews and saved views. Erasure: dissent and outcome authors become "Former member" (label kept, id nulled), saved views deleted.

## Performance

- Indexes above cover the timeline (`workspaceId, status` plus decided/created sort using the existing `[workspaceId, status, id]` index and a new `[workspaceId, decidedAt]`), health counts (six `count` queries in one `$transaction`), graph (`DecisionLink.workspaceId`).
- The graph endpoint returns at most 300 nodes (most recently updated) and their edges, ids and labels only (no bodies).
- NFR-3 seeded test: 1,000 decisions, 2,000 links; assert p95 under 300 ms over 20 calls per endpoint in CI. Layout unit test: 300 nodes under 100 ms.

## Alternatives considered

- **Template fields as columns per type:** clear types, but 20+ nullable columns and a migration per new type. JSON plus a shared template table (`lib/decision-templates.ts`) and strict validation is simpler, and `templateText` keeps search working.
- **Question as a comment column:** fewer joins, but touches the hot `Comment` table and its generated search column; a side table keeps comments unchanged.
- **Reminders from notifications only:** "Needs you" would lag and need clearing logic; reading due dates directly makes recording a revisit clear it instantly.
- **A graph library (React Flow, cytoscape, d3-force):** rejected above.

## Test plan

| Requirement | Suite | Test |
| --- | --- | --- |
| FR-13 to FR-15, FR-17, FR-34 | unit (`lib/decision-templates.test.ts`, `lib/options-matrix.test.ts`, `lib/decision-filters.test.ts`) | Type fields and required keys; matrix totals, ranges, ties; filter codec round-trips and drops unknowns |
| FR-31, NFR-3 | unit (`lib/decision-graph/layout.test.ts`) | Ranks respect DEPENDS_ON and REPLACES, deterministic output, 300 nodes under 100 ms |
| FR-1 to FR-3, FR-13, FR-16, FR-18 to FR-22, FR-26, FR-42, NFR-1 | real database (`server/api/signature-depth.integration.test.mjs`, row 1) | Create and edit with every new field, revisions, search over template text, backfill of owners, default outcome date on finalize, member removal clears owner |
| FR-4 to FR-8 | real database (`question.integration.test.mjs`) | Mark, answer, promote-answers, reopen, permissions, counts |
| FR-9 to FR-12 | real database (`dissent.integration.test.mjs`, extends `decision-review.integration.test.mjs`) | DISAGREE_COMMIT counts as approval for ALL and AT_LEAST; one dissent per member; history; withdrawal |
| FR-23 to FR-28, NFR-6 | real database (`follow-through.integration.test.mjs`) | Reminders exactly once (twice and concurrent runs), owner's zone, Needs you items, recording clears, TOO_EARLY needs a date, digest sections |
| FR-29, FR-30 | real database (`decision-link.integration.test.mjs`) | Same workspace, no self, no duplicate, cycle refused under concurrency |
| FR-31, FR-33, FR-35, FR-36, NFR-3 | real database (`decision-insights.integration.test.mjs`) | Counts match seeded data; timeline grouping; graph limit; timing |
| FR-37, FR-38 | real database (`saved-view.integration.test.mjs`) | Own only, 50 limit, move, stale filter dropped |
| FR-39, FR-40, NFR-2, NFR-7 | each real-database suite | One activity event per action in the same transaction; notification types and levels; every mutation per role |
| FR-44 | `account.integration.test.mjs` | Export and erasure include the new data |
| F1 to F13, FR-43, NFR-5 | Playwright (`e2e/signature-depth/*.spec.ts`, one file per row) | Each flow end to end; second tab updates live; phone width |
| NFR-4 | `e2e/a11y.spec.ts` | Graph, timeline, health, record page with matrix and dissent, light and dark: 0 violations |
| FR-45 | Vitest (`SecurityChangelogRoadmap.test.tsx`, features page test) | Features page describes H2; Changelog entry at release |

## Rollout

1. **Merge into `dev`:** row 1 first (migration plus server fields; no UI change except the slot list). Rows 2 to 8 in any order as their checks pass; row 9 last.
2. **No setup by the author:** no new variables. The reminder step uses the existing `DIGEST_RUN_SECRET`.
3. **Release (author's go):** `migrate-production.yml` runs `20261230_signature_depth` with approval, then the deploy. Changelog entry: "Decisions with depth".
4. **Backing out:** the migration is additive; UI rows can be reverted independently; the reminder step can be removed from the workflow.

## Delivery plan

Row 1 merges first; rows 2 to 8 are built in parallel, each in its own worktree and branch, and merged one at a time when all checks pass (rebasing on the slot-list lines). One issue per row.

| # | Pull request | Owns | Covers |
| --- | --- | --- | --- |
| 1 | `Commons: Decisions: signature depth data, server fields and live rules (H2 FR-13, FR-19 to FR-22, FR-42)` | `prisma/schema.prisma`, migration `20261230_signature_depth`, `packages/validators/src/decision.ts` (+ new `question.ts`, `dissent.ts`, `follow-through.ts`, `decision-link.ts`, `decision-insights.ts`, `saved-view.ts` schemas), `packages/validators/src/live.ts`, `lib/decision-templates.ts`, `lib/options-matrix.ts`, `lib/decision-filters.ts`, `server/services/decision.service.ts` (new fields in create, edit, finalize, list filters, revisions, templateText), `server/services/decision-details.service.ts` + `decision-details.router.ts`, `workspace.permissions.ts` helpers, member-removal owner clearing, `server/live/fromActivity.ts`, `lib/live/rules.ts`, `server/api/root.ts` registrations (all new routers as stubs that later rows fill), slot lists in the record page, `CommentThread` menu, `WorkspaceNavigation`, `HomePage` | FR-13, FR-14, FR-16 (server), FR-17 (server), FR-19 to FR-22, FR-26, FR-42, NFR-1, NFR-2, NFR-7; tests: unit codecs, `signature-depth.integration.test.mjs` |
| 2 | `Commons: Decisions: types, templates, options matrix and details on the form and record (H2 FR-13 to FR-22)` | `components/decision/DecisionTypePicker.tsx`, `TemplateFields.tsx`, `OptionsMatrix.tsx`, `DecisionBadges.tsx`, `DecisionDetailsPanel.tsx`, `CreateDecisionForm.tsx`, `decisionFields.tsx`, the record page's fields section, `DecisionRail` badges; prefill from `?fromComment=&quote=` | FR-13 to FR-22 (UI), FR-43; Playwright `types-matrix.spec.ts` |
| 3 | `Commons: Discussions: promote a comment or selection to a decision, and open questions (H2 FR-1 to FR-8)` | `server/services/question.service.ts`, `question.router.ts`, `components/comment/PromoteToDecision.tsx`, `QuestionControls.tsx`, `components/discussion/OpenQuestions.tsx`, source quote block on the record page, pulse count in `home.service.ts` (`workspacePulse` only), QUESTION_ANSWERED notification | FR-1 to FR-8, FR-40 (question); `question.integration.test.mjs`, `promote-questions.spec.ts` |
| 4 | `Commons: Decisions: disagree and commit, and dissent notes (H2 FR-9 to FR-12)` | `decision-review.service.ts` (DISAGREE_COMMIT in `summarizeReviews` and `applyRule`), `components/decision/DecisionReviews.tsx`, `DisagreeAndCommit.tsx`, `server/services/dissent.service.ts`, `dissent.router.ts`, `DecisionDissent.tsx`, DISSENT_ADDED notification | FR-9 to FR-12, FR-40 (dissent); `dissent.integration.test.mjs`, `dissent.spec.ts` |
| 5 | `Commons: Decisions: revisits, assumptions, outcome reviews and reminders (H2 FR-23 to FR-28)` | `server/services/follow-through.service.ts`, `follow-through.router.ts`, `server/services/decision-reminders.service.ts`, `app/api/decisions/reminders/route.ts`, `.github/workflows/daily-digest.yml` step, `home.service.ts` (`needsYou` kinds REVISIT, OUTCOME_REVIEW, QUESTION), `digest.service.ts` + `digest.email.ts` sections, `RevisitDialog.tsx`, `OutcomeReview.tsx`, `FollowThroughHistory.tsx`, Needs you item rendering in `components/home` | FR-23 to FR-28, FR-40, FR-41, NFR-6; `follow-through.integration.test.mjs`, `follow-through.spec.ts` |
| 6 | `Commons: Decisions: links between decisions and the decision graph (H2 FR-29 to FR-32)` | `server/services/decision-link.service.ts`, `decision-link.router.ts`, `components/decision/DecisionLinks.tsx`, `lib/decision-graph/layout.ts`, `components/decision-graph/*`, route `decisions/graph/page.tsx`, `decisionInsights.graph` | FR-29 to FR-32; `decision-link.integration.test.mjs`, layout unit test, `graph.spec.ts` |
| 7 | `Commons: Decisions: timeline, health and filters (H2 FR-33 to FR-36)` | `server/services/decision-insights.service.ts` (timeline, health, healthForHome), `decision-insights.router.ts`, `components/decision-insights/*`, routes `decisions/timeline`, `decisions/health`, filter bar in `DecisionRail`, Home health card, Decisions sub-navigation (List, Timeline, Graph, Health) | FR-33 to FR-36, NFR-3; `decision-insights.integration.test.mjs`, `timeline-health.spec.ts` |
| 8 | `Commons: Workspace: saved views in the sidebar (H2 FR-37, FR-38)` | `server/services/saved-view.service.ts`, `saved-view.router.ts`, `components/saved-views/*`, the Views section in `WorkspaceNavigation`, Save view button on list, timeline and discussions | FR-37, FR-38; `saved-view.integration.test.mjs`, `saved-views.spec.ts` |
| 9 | `Commons: Decisions: export, erasure, landing pages and canvas boards for signature depth (H2 FR-44, FR-45)` | `account.service.ts` export and erasure, `app/(marketing)/features` copy, a11y additions, canvas Built boards (record with matrix and dissent, graph, timeline, health, promote, revisit; desktop, tablet, phone × light and dark) | FR-44, FR-45, NFR-4 |

## January list

Refinements deliberately left out so H2 fits the deadline:

- Workspace-defined templates and custom fields; per-type required fields beyond one.
- Shared (workspace) saved views and pinning views for the team.
- Graph: clustering by type or owner, path highlighting ("everything this depends on"), export as image.
- Matrix: notes per score, sensitivity ("what if this weight were 3").
- Revisit: snooze, delegate to another member, email reminder once a sending domain exists.
- Outcome analytics across decisions ("what works for this team").
- Timeline: zoomable time axis instead of month groups.
- Health: trend over time and a weekly health line in the digest.
