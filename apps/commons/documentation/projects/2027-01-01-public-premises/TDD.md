# TDD: Public Premises

Status: draft for the author's review, 2027-01-01 · Issue #457. Implements `FRD.md`. Checked against `dev` at cf18104.

## Context

Code this builds on, all under `apps/commons`:

| Code | Use |
| --- | --- |
| `DecisionAssumption` (H2), `server/services/decision-details.service.ts` `setAssumptions`, `follow-through.service.ts` `recordRevisit` | Reasons. Both write `state` by hand today and must refuse it for linked reasons |
| `server/services/decision.service.ts` `supersede` | Closes reopenings |
| `server/services/decision-record.ts` | The record's data |
| `app/api/work/sweep/route.ts`, `server/utils/scheduler-auth.ts`, `.github/workflows/work-sweep.yml` | The sweep pattern: 45 s budget, `done: false`, called up to 8 times every 10 minutes |
| `recordActivity`, `server/live/fromActivity.ts`, `packages/validators/src/live.ts`, `lib/live/rules.ts` | Activity and live notices. Notices hold ids only |
| `server/services/home.service.ts`, `notification.preferences.ts` | Needs you and notifications |
| `server/middleware/rateLimit.ts` `createRateLimitGuardByKey` | Limits per address |
| `GITHUB_CLIENT_ID`, `GITHUB_CLIENT_SECRET` (optional, used for sign-in) | Higher GitHub limit for public reads |

Nothing today names a platform-level person; the curator is new.

### Facts checked, 2027-01-01

| Fact | Source |
| --- | --- |
| An OAuth app may use its client id and secret to read public data, 5,000 requests an hour per app; 60 an hour without credentials; 100 concurrent | [GitHub: rate limits](https://docs.github.com/en/rest/using-the-rest-api/rate-limits-for-the-rest-api) |
| A 304 does not count against the limit when the request is authorised | [GitHub: best practices](https://docs.github.com/en/rest/using-the-rest-api/best-practices-for-using-the-rest-api) |
| `GET /repos/{owner}/{repo}/license` gives path, blob sha and SPDX id. Redis, Terraform and PostgreSQL all read `NOASSERTION` | Called directly |
| A renamed repository still answers, under its new name and the same id (`facebook/create-react-app` answers as `react/create-react-app`) | Called directly |
| `https://raw.githubusercontent.com/nodejs/Release/main/schedule.json` has an `end` for each major: 18 on 2025-04-30, 20 on 2026-04-30, 22 on 2027-04-30, 24 on 2028-04-30 | Read directly |
| A deprecated npm version has a `deprecated` string in `registry.npmjs.org/<name>/latest`; `npm deprecate` with an empty message undoes it | Read for `request`, `tslint`, `node-sass`; [npm docs](https://docs.npmjs.com/cli/v11/commands/npm-deprecate) |
| In Next 16 a route handler expires a tag at once with `revalidateTag(tag, { expire: 0 })` | `next/dist/docs` of the installed 16.4.6 |

Because SPDX reads `NOASSERTION` for the very projects we care about, the licence check compares the **licence file's blob sha** and uses the SPDX id only as information.

## Design overview

```
git: premises/P-0031.json ──import──▶ Premise (DRAFT) ──curator publishes──▶ PUBLISHED
                                                                    │
sweep ─▶ check source ─▶ UNCHANGED | UNREADABLE ─▶ PremiseCheck     │
                     └─▶ DIFFERENT twice ─▶ PremiseFinding (OPEN)   │
                                              │ Confirm             │
                                              ▼                     ▼
                              PremiseChange (fanOutAt = now + 10 min), answer moves, page expires
                                              │ sweep, after fanOutAt
                                              ▼
           reason FAILED ─▶ DecisionReopening, Decision.reopenedAt ─▶ activity, notification, live
```

| Question | Options | Chosen |
| --- | --- | --- |
| Model of "reopened" | New `DecisionStatus`; **rows plus a date on the decision**; derive from failed reasons | Rows. A new status would touch every status switch and filter, and lose "it was decided". Deriving cannot hold who kept it and why |
| Where the answer lives | Files; **database**; both | Database. The import never touches answer or history |
| Fan-out | In the request; **the sweep, after a hold** | The hold makes undo possible, and 1,000 decisions do not fit one request |
| Shared helper for check and repository check | Two clients; **one fixed-host client** | One place for SSRF safety |

## Data model

Migration `20270105_public_premises`, after H7's `20270104_enterprise`. All additive.

```prisma
enum PremiseStatus { DRAFT PUBLISHED }
enum PremiseAnswer { HOLDS NO_LONGER }
enum PremiseCheckKind { REPO_LICENSE END_DATE NPM_DEPRECATED REPO_ARCHIVED }
enum PremiseCheckOutcome { UNCHANGED DIFFERENT UNREADABLE }
enum PremiseFindingStatus { OPEN CONFIRMED REJECTED }
enum ReopeningOutcome { KEPT REPLACED CORRECTED }

model Premise {
  id             String             @id @default(cuid())
  number         Int                @unique
  status         PremiseStatus      @default(DRAFT)
  answer         PremiseAnswer
  statement      String             // "Redis is BSD licensed"
  content        Json               // validated: why, holdsWhen, ifYouReliedOnIt, subject, evidence[], history[]
  contentHash    String
  sourceUrl      String
  checkKind      PremiseCheckKind?
  checkTarget    Json?              // { repo, repoId } | { package } | { endsOn, scheduleUrl, key }
  baseline       Json?              // { path, sha, spdx } | { deprecated } | { archived }
  changedOn      DateTime?          // date of the current answer, when known
  lastCheckedAt  DateTime?          // last readable check
  lastAttemptDay DateTime?          // UTC day; the daily claim
  snoozedUntil   DateTime?          // after "Commons read it wrong"
  publishedAt    DateTime?
  createdAt      DateTime           @default(now())
  updatedAt      DateTime           @updatedAt
  checks   PremiseCheck[]
  findings PremiseFinding[]
  changes  PremiseChange[]
  events   PremiseEvent[]
  reasons  DecisionAssumption[]
  @@index([status, answer, number])
  @@index([status, lastAttemptDay])
}

model PremiseCheck {
  id        String              @id @default(cuid())
  premiseId String
  outcome   PremiseCheckOutcome
  observed  Json?
  problem   String?             // "timeout", "404", "unexpected body"
  createdAt DateTime            @default(now())
  premise   Premise             @relation(fields: [premiseId], references: [id], onDelete: Cascade)
  @@index([premiseId, createdAt])
  @@index([createdAt])
}

model PremiseFinding {
  id           String               @id @default(cuid())
  premiseId    String
  status       PremiseFindingStatus @default(OPEN)
  before       Json
  observed     Json
  settledAt    DateTime?
  settledById  String?
  rejectReason String?              // WORDING | STILL_TRUE | MISREAD
  note         String?
  createdAt    DateTime             @default(now())
  premise      Premise              @relation(fields: [premiseId], references: [id], onDelete: Cascade)
  settledBy    User?                @relation(fields: [settledById], references: [id], onDelete: SetNull)
  @@index([status, createdAt])
}

model PremiseChange {
  id             String         @id @default(cuid())
  premiseId      String
  findingId      String?        @unique
  fromAnswer     PremiseAnswer
  toAnswer       PremiseAnswer
  changedOn      DateTime
  summary        String
  sourceUrl      String
  confirmedById  String?
  confirmedAt    DateTime       @default(now())
  fanOutAt       DateTime       // confirmedAt + 10 minutes
  fanOutDoneAt   DateTime?
  correctedAt    DateTime?
  correctedById  String?
  correction     String?
  correctionDoneAt DateTime?    // its own fan-out
  premise        Premise        @relation(fields: [premiseId], references: [id], onDelete: Cascade)
  reopenings     DecisionReopening[]
  @@index([premiseId, confirmedAt])
  @@index([fanOutDoneAt, fanOutAt])
}

model PremiseEvent {            // append only; no update or delete in the service
  id        String   @id @default(cuid())
  premiseId String
  kind      String   // IMPORTED EDITED PUBLISHED SENT_BACK FOUND CONFIRMED REJECTED CORRECTED
  actorId   String?
  actorLabel String
  detail    Json
  createdAt DateTime @default(now())
  premise   Premise  @relation(fields: [premiseId], references: [id], onDelete: Cascade)
  @@index([premiseId, createdAt])
}

model DecisionReopening {
  id              String            @id @default(cuid())
  workspaceId     String
  decisionId      String
  premiseId       String
  premiseChangeId String?           // null: the premise was already false when it was imported
  cause           String            // the sentence shown, kept as it was
  openedAt        DateTime          @default(now())
  closedAt        DateTime?
  outcome         ReopeningOutcome?
  closedById      String?
  closedByLabel   String?
  reason          String?
  decision        Decision          @relation(fields: [workspaceId, decisionId], references: [workspaceId, id], onDelete: Cascade)
  change          PremiseChange?    @relation(fields: [premiseChangeId], references: [id], onDelete: Restrict)
  closedBy        User?             @relation(fields: [closedById], references: [id], onDelete: SetNull)
  @@unique([decisionId, premiseChangeId])
  @@index([workspaceId, closedAt])
  @@index([decisionId, closedAt])
}
```

Changes to existing models: `Decision.reopenedAt DateTime?` (index `[workspaceId, reopenedAt]`), set when the first reopening opens and cleared when the last one closes; `DecisionAssumption.premiseId` (FK, Restrict), `acknowledgedAt`, `failedByChangeId` and `@@unique([decisionId, premiseId])`; `DecisionRevisionAction` gains `REOPEN` and `KEEP`; `NotificationType` gains `DECISION_REOPENED` and `DECISION_REOPENING_CORRECTED`. The back relations on `User` follow.

Raw SQL in the migration: a partial unique index, one OPEN finding per premise (`CREATE UNIQUE INDEX … ON "PremiseFinding"("premiseId") WHERE status = 'OPEN'`), and a check that `acknowledgedAt` and `failedByChangeId` are null while a reason holds.

PostgreSQL cannot use a new enum value in the transaction that adds it. The migration only adds the values.

## The premise file

`apps/commons/premises/P-0031.json`, one per premise:

```json
{
  "number": 31,
  "statement": "Redis is BSD licensed",
  "answer": "NO_LONGER",
  "changedOn": "2024-03-20",
  "why": "Teams chose Redis because they could run, change and host it freely.",
  "holdsWhen": "Redis 7.2 and earlier stay under the BSD license.",
  "ifYouReliedOnIt": "Check which version you run. If you are moving to 7.4 or later, the decision needs another look.",
  "history": [
    { "on": "2024-03-20", "text": "Redis moves version 7.4 and later to RSALv2 and SSPLv1.", "sourceUrl": "https://redis.io/blog/redis-adopts-dual-source-available-licensing/" }
  ],
  "sourceUrl": "https://redis.io/blog/redis-adopts-dual-source-available-licensing/",
  "evidence": [{ "quote": "Starting with Redis 7.4, Redis will be dual-licensed", "url": "https://redis.io/blog/redis-adopts-dual-source-available-licensing/" }],
  "subject": { "name": "Redis", "npm": ["redis", "ioredis"], "docker": ["redis"], "words": ["Redis"], "brokenFrom": "7.4" },
  "check": null,
  "review": { "writtenBy": "agent", "verifiedBy": "a different agent", "verifiedOn": "2027-01-02" }
}
```

- `lib/premises/schema.ts` (Zod) validates every file; a Vitest test loads the folder and fails on: a duplicate or changed number, a name that does not match its number, a missing source or evidence, `HOLDS` without `check`, `NO_LONGER` without `changedOn` unless `knownBy` is given, `writtenBy` equal to `verifiedBy`, or a `holds` premise whose end date has passed.
- `changedOn` is used only when a primary source gives the day. Otherwise `knownBy` holds the day we saw it, and the page says "No longer true, seen on 1 January 2027".
- **Import** (`server/premises/import.ts`) runs at the start of each sweep. The files are bundled through a generated index. New numbers become DRAFT. Changed content on a published premise updates `content` and writes EDITED with the old text, but a changed `statement` or `check` target does not apply: a new statement needs a new number. `answer` is read only when the draft is created.

### The first ten

| No. | Statement | Answer | Check | Source read for this document |
| --- | --- | --- | --- | --- |
| P-0003 | PostgreSQL is open source under the PostgreSQL License | Holds | REPO_LICENSE `postgres/postgres` (`COPYRIGHT`) | The file |
| P-0009 | Heroku has a free tier | Ended 2022-11-28 | Settled | [Heroku changelog](https://devcenter.heroku.com/changelog-items/2461) |
| P-0018 | Terraform is open source | Ended 2023-08-10, for future releases | Settled | [HashiCorp](https://www.hashicorp.com/en/blog/hashicorp-adopts-business-source-license) |
| P-0031 | Redis is BSD licensed | Ended 2024-03-20, from 7.4 | Settled | [Redis](https://redis.io/blog/redis-adopts-dual-source-available-licensing/) |
| P-0047 | Node 18 gets security fixes | Ended 2025-04-30 | Settled | Node schedule |
| P-0052 | Node 24 gets security fixes | Holds to 2028-04-30 | END_DATE | Node schedule |
| P-0053 | Node 22 gets security fixes | Holds to 2027-04-30 | END_DATE | Node schedule |
| P-0054 | Valkey is BSD licensed | Holds | REPO_LICENSE `valkey-io/valkey` (`COPYING`) | The file; [Linux Foundation](https://www.linuxfoundation.org/press/linux-foundation-launches-open-source-valkey-community) |
| P-0055 | The npm package `request` is maintained | No longer. The registry marks it deprecated; we found no day for that, so use `knownBy` | Settled | The registry entry |
| P-0056 | The Atom editor is maintained | Ended 2022-12-15 | Settled | [GitHub](https://github.blog/news-insights/product-news/sunsetting-atom/); `atom/atom` is archived |

[Redis 8 added AGPLv3 on 1 May 2025](https://redis.io/blog/agplv3/). As the mock-up says, that bears on a different statement, "Redis is open source", with its own number. P-0031 stays false.

PostgreSQL's file holds a year range, so it will open a finding every January. That is correct behaviour and a good first lesson for the curator.

## Checks

`server/premises/checks/{license,end-date,npm,archived}.ts`, each `(target, baseline, http) => { outcome, observed, problem }`.

| Kind | UNCHANGED | DIFFERENT | Everything else is UNREADABLE |
| --- | --- | --- | --- |
| REPO_LICENSE | 200, same repository id, same path, same sha | Same id and path, other sha | 404, other path, other id, no licence |
| END_DATE | Today is on or before the baseline `endsOn`, and the schedule still says so | Today is after `endsOn`, or the schedule gives another date | Schedule unreachable or key missing (the stored date is still shown) |
| NPM_DEPRECATED | 200 and no `deprecated` | `deprecated` is a non-empty string | Any other |
| REPO_ARCHIVED | 200, same id, `archived: false` | Same id, `archived: true` | 404, other id |

- The HTTP client (`server/premises/http.ts`) allows three hosts by exact name: `api.github.com`, `registry.npmjs.org`, `raw.githubusercontent.com` (one path: the Node schedule). HTTPS only, no proxying of user text into a host, 8 s timeout, 1 MB cap, and redirects followed only to the same host, at most 2.
- GitHub requests use Basic auth with the client id and secret when both are set, and a generic `User-Agent: commons-premises`.
- Claim: `UPDATE "Premise" SET "lastAttemptDay" = today WHERE id = … AND ("lastAttemptDay" IS NULL OR "lastAttemptDay" < today)`; one row updated means this run has it. Ten at a time.
- DIFFERENT: wait 30 seconds or more (at the end of the same call), read again, compare observed values. Equal: create the finding, `FOUND` event, curator notice. Not equal: record UNREADABLE with `problem: "two reads disagreed"`.
- Unreadable premises are tried once more by the last sweep of the day (after 20:00 UTC).

## Settling a finding

`server/premises/curator.service.ts`. Every procedure uses `curatorProcedure`: signed in, `isCurator(userId)` from `PREMISE_CURATORS`, `twoStepService.isEnabled`; otherwise NOT_FOUND, except the two-step message for a listed account.

- `confirm({ findingId, changedOn, summary, sourceUrl })`: one transaction. Lock the premise row; require the finding OPEN (else CONFLICT with the result); create the change with `fanOutAt = now() + interval '10 minutes'`; flip the answer; set the baseline; write the event. After commit: `revalidateTag("premises", { expire: 0 })`, emit `premise.changed`.
- `changeByHand`: the same without a finding.
- `reject({ findingId, reason, note })`: WORDING and STILL_TRUE set the baseline to what was observed; MISREAD sets `snoozedUntil` to 7 days ahead for that observed value.
- `correct({ changeId, reason })`: only the latest uncorrected change. Sets `correctedAt`, returns answer, `changedOn` and baseline to what they were (kept in the CONFIRMED event's detail). If `fanOutAt` has not passed, set `fanOutDoneAt` and `correctionDoneAt` in the same transaction, so nothing runs. Undo is this with a fixed reason, "Undone within 10 minutes".
- `impact(premiseId)`: two counts, with an index on `DecisionAssumption.premiseId`.
- The sentence offered in Confirm comes from a template per check kind, for example "The license file of {repo} changed." For a licence the curator must say what it changed to; a sentence is offered but the field is focused.

### The screen

`/premises/curate` lists findings, then drafts. `/premises/curate/[findingId]`:

```
Is this real?
P-0003 · PostgreSQL is open source under the PostgreSQL License

What changed
The license file in postgres/postgres is not the one we last accepted.
[ Compare the two versions ↗ ]   [ Open the source ↗ ]

Answer now              If you confirm
Still true              No longer true

What happens next
The public page changes now. 7 decisions in 3 workspaces
will reopen in 10 minutes. You can undo until then.

▸ Technical details
────────────────────────────────────────
[ Not a real change ]          [ Confirm ]
```

- "Compare" opens GitHub's own diff of the file between the two blobs' commits when known, else the file's history page.
- Confirm opens the three fields in place, already filled in, and becomes "Confirm and publish". Not a real change opens three choices as large buttons; picking one settles it.
- Both buttons are 48 px high and stick to the bottom on phones, above the safe area. Neither is styled as the expected answer: same size, outline and solid.
- Settings > Account gains a line "Account ID" with a copy button, which is how the author finds the value for `PREMISE_CURATORS`.

## Reopening

`server/premises/fan-out.ts`, run first in the sweep, oldest change first:

1. Skip a change that is corrected. If `fanOutAt` is in the future, skip.
2. Take 50 reasons: `premiseId = X`, and for a change to NO_LONGER `state = HOLDING`, joined to decisions that are not deleted and not SUPERSEDED.
3. For each decision, one transaction: `lockDecision`; read the change again and stop if it was corrected; set the reason FAILED with `note = summary`, `checkedAt`, `failedByChangeId`; if DECIDED, insert the reopening (`ON CONFLICT DO NOTHING`) and set `reopenedAt`; bump `version`; write a revision (`REOPEN`, actor null, label "Commons"); `recordActivity(DECISION_REOPENED, actor null)`; notification with dedupe key `reopened:{changeId}:{decisionId}:{userId}`.
4. None left: set `fanOutDoneAt`.

A change to HOLDS sets reasons back to HOLDING and clears `acknowledgedAt`; open reopenings stay, and the record derives "True again since" from the premise. A corrected change runs the reverse: reasons with `failedByChangeId = change` return to HOLDING; its open reopenings close as CORRECTED; `reopenedAt` is recalculated; notifications go out. `correctionDoneAt` marks the end. If fan-out was half done, the correction handles what was done and step 1 stops the rest.

A reason linked after a confirmation is marked FAILED by the link dialog, with `failedByChangeId` and the reopening's `premiseChangeId` set to the latest change, so step 2 does not see it and a later correction does. If that decision already had a reopening for the same change (unlinked, then linked again), the dialog offers "Link only".

**Recipients:** `reopeningRecipients(decision)` gives the owner if still a member, else the creator if still a member, else managers. Needs you uses the same function, so the two cannot differ.

**Keep** (`server/services/decision-reopening.service.ts`, `keep({ workspaceId, decisionId, expectedVersion, reason })`): permission by `canKeepDecision` (owner; creator when there is no owner; managers), lock, version check, close all open reopenings as KEPT, set `acknowledgedAt` on failed linked reasons, clear `reopenedAt`, revision `KEEP` with the reason, activity `DECISION_KEPT`.

**Supersede:** in the same transaction, close open reopenings as REPLACED and clear `reopenedAt`.

**Existing writers:** `setAssumptions` accepts `premiseId` and ignores a sent `state` for linked reasons, but refuses one that differs from the premise. `recordRevisit` skips linked reasons and shows their state. Both must send back `acknowledgedAt` untouched.

**Curator push:** `pushService` sends notifications that belong to a workspace, and a finding belongs to none. Row A6 adds `pushService.sendToUser(userId, { title, body, url })` on the same subscriptions and quiet hours. If it slips, the Home card still ships.

## Who reads the new fields

| Surface | Change |
| --- | --- |
| Record | `reopenings`, and `premise { number, statement, answer, changedOn }` on each reason; `ReopenedBand` slot above the title block |
| Lists, search, saved views | `reopened` filter; `reopenedAt` in the row; the words "Decided, reopened" |
| Health | `reopened` measure; failed assumptions add `acknowledgedAt: null` |
| Timeline | REOPENED and KEPT events from `DecisionReopening` |
| Graph | `reopened` on a node; the node's label says so |
| Home | `DECISION_REOPENED` in `NeedKind`, rank just below review requests |
| ADR | "Redis is BSD licensed (P-0031, no longer true since 2024-03-20)" and a Reopened section |
| H6 | Catch me up gets DECISION_REOPENED and DECISION_KEPT sentences; Ask's source text for a decision says it is reopened |
| Account export and erasure | Reopenings the person closed; erasure sets the label to "Former member". Curator ids in premise events are removed too, leaving "A curator" |
| H7 | Guests see the band without actions. API and webhooks: see the January list |

## APIs

| Procedure or route | Who | Notes |
| --- | --- | --- |
| `premise.search`, `premise.byNumber` | Public | Published only; fields from one `publicPremise` select |
| `premise.useTargets` | Signed in | The person's editable decisions |
| `decision.linkPremise`, `unlinkPremise` | Can edit assumptions | `{ assumptionId \| text, number, reopen }`, `expectedVersion` |
| `decision.keep` | See above | |
| `reasons.list` | Member | Cursor pages |
| `premiseCurator.*` | Curator | `queue`, `finding`, `confirm`, `reject`, `changeByHand`, `correct`, `drafts`, `publish`, `sendBack` |
| `GET /api/premises/v1/premises`, `/premises/[id]` | Anyone | `Access-Control-Allow-Origin: *`, GET only, ETag, `license`, `licenseUrl`, `attribution` |
| `POST /api/premises/check` | Anyone, limited | Repository check |
| `POST /api/premises/sweep` | Scheduler | Answers `{ done, fannedOut, checked, found }` |

H7 reserves `/api/v1/[...path]`, so the open data sits under `/api/premises/v1`.

## Repository check

`lib/premises/match/*` is pure: `(files, premises) => results`. `server/premises/repo-check.ts` fetches. `scripts/check-repository.mjs owner/repo` runs both from a terminal.

1. **Parse.** `owner` matches `^[A-Za-z0-9](?:[A-Za-z0-9-]{0,38})$`, `repo` matches `^[A-Za-z0-9._-]{1,100}$` and is not `.` or `..`. For an address, parse with `URL`, require `https:`, host exactly `github.com` or `www.github.com`, no port or credentials, exactly two path parts, strip `.git`.
2. **Fetch.** Repository (1 request), tree of the default branch, recursive (1), then up to 30 blobs by sha, six at a time. At most 32 requests, one 8 s `AbortSignal`. If GitHub marks the tree as truncated, use the entries given and say the repository was only partly read.
3. **Choose files** in this order: root `package.json`, `.nvmrc`, `.node-version`, `.tool-versions`, `Dockerfile*`, `docker-compose*.yml`, `compose*.yml`, `*.tf` at the root, `README.md`; then `docs/adr/**`, `docs/decisions/**`, `adr/**`, `doc/adr/**` (`.md`, newest number first); then `package.json` up to two folders deep.
4. **Match.**

| Evidence | Rule |
| --- | --- |
| Names it | An exact major in `.nvmrc`, `.node-version`, `.tool-versions`, `FROM node:18…`, `image: redis:7.4`. Ranges do not count |
| Depends on it | A package in `dependencies` or `devDependencies` that `subject.npm` lists |
| Mentions it | A whole word from `subject.words`, in decision files only, outside code blocks and links |
| Cites it | `\bP-\d{4,}\b` in any file read |

A client library is not the server: `ioredis` gives "package.json depends on a Redis client", never "uses Redis 7.4". Where `brokenFrom` exists and a version is named, versions below it are not reported.

5. **Cache** the results in Redis for 24 hours by `repo id + commit sha + register version`. Without Redis, no cache and the limits still apply as the limiter does today.

Errors: 404 and 403 without a rate header read as private or missing; 403 or 429 with `x-ratelimit-remaining: 0` or `retry-after` opens a breaker until the reset time; 5xx and timeouts read as GitHub down. The app reads its remaining quota from each answer and stops new checks under 500, so the daily checks always have room.

## Live updates

| Change | Notice | Refetches |
| --- | --- | --- |
| Reopened, corrected | `decision.reopened` (`w`, `d`) | Record, lists, Home, health, graph, timeline, reasons |
| Kept, linked | `decision.kept`, `decision.updated` | The same |
| Finding opened or settled | `premise.curator` (`u`), one per curator | Curator queue, Home card |
| Public page | None: signed-out visitors have no channel | The page asks for its JSON with `If-None-Match` every 60 s while visible |

Notices hold ids only, as today.

## Security and privacy

- Curator rights never come from a role, a database field or a request. An empty or malformed `PREMISE_CURATORS` means nobody.
- Public routes read through one select without drafts, findings' raw values, curators or counts. A test compares the JSON's keys with a fixed list.
- Premise text is rendered as text. Links must be `https:` and open with `rel="noopener"`.
- A repository's text is never rendered except the file path and the matched word, both escaped. File contents are not stored or logged.
- Fan-out reads across workspaces. It is a system job like the other sweeps; it returns counts only. H7's membership markers apply where it reads members.
- The client secret is sent only to `api.github.com` and never in an address.

## Performance

Public pages use `unstable_cache` with the tag `premises` and expire on publish, confirm, correct, import and (once per sweep) new check dates. 100 premises mean about 100 outside requests a day. Fan-out: one transaction of about 8 statements per decision; at 150 ms each, 1,000 decisions take 150 s, four calls. This is an estimate; the integration test records the real time.

## Alternatives considered

- **endoflife.date as the source.** Good data, but second-hand. We read each project's own schedule; where a project publishes only a web page, the date is stored with that page as the source and checked by date alone.
- **Scraping announcement pages.** They change without meaning. Left out.
- **Git history as the audit log.** Shows what an agent merged, not what a person confirmed.
- **Reopening at once.** No way to take back a slip.
- **A wiki with accounts that edit.** Needs moderation we cannot staff.

## Test plan

| Requirement | Suite | Test |
| --- | --- | --- |
| FR-1, FR-10 | Vitest `lib/premises/files.test.ts` | Every file against the schema and the bar |
| FR-2 to FR-9 | Vitest pages; Playwright `e2e/premises/register.spec.ts` | Without JavaScript; canonical redirect; filter in the address; axe; 360 px |
| FR-11 to FR-16 | `server/api/premise.integration.test.mjs` with a stand-in HTTP client | Every kind by every outcome: the answer never moves; two sweeps, one check; two reads that disagree |
| FR-17 to FR-28 | Same suite; Playwright `curate.spec.ts` at 360 px | Access matrix; confirm, double confirm, undo before and after the sweep, correct, reject and baseline; the finding screen read aloud in order |
| FR-29 to FR-42 | `server/api/reopening.integration.test.mjs` | Stop the sweep after each decision; proposed, decided, replaced, deleted; kept then corrected; replaced then corrected; true again; stale version on Keep |
| FR-43 to FR-49 | Same; `home`, `search`, `decision-insights`, `account` suites | Recipients when the owner left; counts unchanged; export |
| FR-50 | Same | Key list; ETag 304; CORS |
| FR-51 to FR-56 | Vitest `lib/premises/match/*.test.ts` with 12 fixture repositories | Hostile addresses; `>=18`; Redis below 7.4; truncated tree; breaker |
| NFR-1 | Playwright `e2e/premises/reopened.spec.ts` | Confirm in one browser, run the sweep with the clock moved, watch the record, Home and lists change in another; keep it; the marker goes |

`test:premises-api` joins the "horizons-1" shard in `scripts/ci-backend.mjs`. CI never calls GitHub or npm.

## Rollout

1. Merge row 1, then the parallel rows, then the finish row.
2. **Setup by the author:**
   - Turn on two-step sign-in (Settings > Security).
   - Copy the Account ID from Settings > Account and add `PREMISE_CURATORS` in Vercel, Production, with that value. It is not a secret. Redeploy.
   - Nothing else. The sweep uses the existing `DIGEST_RUN_SECRET`; GitHub reads use the sign-in client id and secret.
3. **Release**, on the author's word: `migrate-production.yml` with `20270105_public_premises`, then deploy. Run the sweep workflow once by hand to import the drafts. The author reads and publishes them. `/premises` shows "The first premises are being checked" until one is published, and the landing page links to it only then.
4. **Backing out:** disable the workflow to stop checks and reopening. Unset `PREMISE_CURATORS` to freeze answers. The migration is additive. Open markers can still be closed with Keep.

## Delivery plan

Rows marked **Now** need nothing from H7. "After 456" means after H7's foundation pull request merges, not all of H7. One issue, branch and worktree per row; merge one at a time when every check passes.

| # | Row | Owns | Covers | Starts |
| --- | --- | --- | --- | --- |
| A1 | Premise files, schema and the first 30 | `apps/commons/premises/*`, `lib/premises/schema.ts`, `name.ts` (the name), file tests | FR-1, FR-10 | **Now** |
| A2 | Checks and the HTTP client, pure | `server/premises/http.ts`, `server/premises/checks/*`, unit tests | FR-12, FR-13, NFR-6 | **Now** |
| A3 | Matching and the terminal script | `lib/premises/match/*`, `scripts/check-repository.mjs`, fixtures. Then run the 20-project test | FR-51 to FR-54 | **Now** |
| A4 | Foundation: schema, migration, validators, curator guard, live kinds, notification and activity kinds, stub routers, slots | `prisma/*`, `packages/validators/src/premise.ts` and `live.ts`, `server/env.ts`, `server/premises/curator.ts`, stubs | Data model | After 456 |
| A5 | Import, daily checks, findings, the sweep and its workflow | `server/premises/{import,sweep,findings}.ts`, `app/api/premises/sweep`, `.github/workflows/premises-sweep.yml` | FR-11 to FR-16 | After A1, A2, A4 |
| A6 | The curator's screen | `server/premises/curator.service.ts`, `app/(workspace)/premises/curate/*`, `components/premises/curate/*`, Account ID line, Home card | FR-17 to FR-28 | After A4 |
| A7 | Public pages and open data | `app/(marketing)/premises/*`, `app/(workspace)/premises/use`, `app/api/premises/v1/*`, `components/premises/public/*`; `/premises/use` and `/premises/curate` in the `proxy.ts` matcher | FR-2 to FR-9, FR-50 | Layout **now** with the files; data after A4 |
| A8 | Linking and reopening | `server/premises/fan-out.ts`, `decision-reopening.service.ts`, edits to `decision-details`, `follow-through`, `decision.service`, `ReopenedBand`, `KeepDialog`, `LinkPremise` | FR-29 to FR-42 | After A4 |
| A9 | Everywhere else | Home, notifications, lists, search, health, timeline, graph, ADR, catch-up | FR-43 to FR-47 | After A4; merges after A8 |
| A10 | Reasons page and "What we rely on" | `app/(workspace)/workspace/[workspaceId]/reasons/*`, `server/premises/reasons.service.ts` | FR-48, FR-49 | After A4. Cut first |
| A11 | Repository check page | `app/(marketing)/premises/check/*`, `app/api/premises/check`, `server/premises/repo-check.ts` | FR-51 to FR-56 | After A3; needs no schema if it reads the files |
| A12 | Finish | Export and erasure, axe, two-browser tests, Security and Features copy, changelog, `docs/how-to-do-devops.md` | The rest | Last; after H7's finish row for the shared public pages |

**Launchable subset:** A1, A2, A4 to A9, A12. **Cut in this order:** A10, open data in A7, A11.

If the redesign is late, every row uses the current components and tokens; the redesign re-themes them.

## January list

- Reopen by hand, and reopen from a private reason that failed on a revisit.
- Withdraw a premise; replace one number with another.
- Check settled premises for "true again".
- `reopenedAt` and premise numbers in H7's public API; `decision.reopened` and `decision.kept` webhooks.
- More schedules for end dates (Python, PostgreSQL, Ubuntu); more registries (PyPI, crates.io).
- Follow a premise by email or feed without a decision.
- Lockfiles, `go.mod`, `requirements.txt`; GitLab.
- A public list of curators, when there is more than one and they agree.
- An own domain.
