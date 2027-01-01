# TDD: Public Premises

Status: first release approved for building by the author, 2027-01-01, starting with A1, A3 and A13a; the rest is a draft for review · Issue #457. Implements `FRD.md`. Checked against `dev` at cf18104.

## Context

Code this builds on, all under `apps/commons`:

| Code | Use |
| --- | --- |
| `DecisionAssumption` (H2), `server/services/decision-details.service.ts` `setAssumptions`, `follow-through.service.ts` `recordRevisit` | Reasons. Both write `state` by hand today and must refuse it for linked reasons |
| `server/services/decision.service.ts` `create`, `supersede` | Every way of making a decision ends in `create`, so the saved check goes there. `supersede` closes reopenings |
| `components/decision/CreateDecisionForm.tsx`, `decisionFields.tsx` | One form for discussions, comments, messages, pages and AI drafts (and polls by address). It has no reasons today: `createDecisionFieldsSchema` has no such field |
| `components/poll/ConvertPollDialog.tsx`, `server/services/slash.service.ts`, `meeting.service.ts` | The ways in that do not use that form |
| `components/intelligence/checks/useDecisionCheck.tsx` (H6) | The AI check on Propose. Ours is separate, runs before it, and works without AI |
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
writing: text ─▶ match in the browser ◀── list of published premises (confirmed answers, past their hold)
                     │ notice: Change it | Rely on it anyway | Not about this
                     ▼ save
         server matches the saved text again ─▶ DecisionPremiseNotice, reasons linked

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
| Where text is matched | The server, on each pause in typing; **the browser, and the server again on save** | Unsaved text stays with the person, it is instant, and a saved decision can't skip it |
| How text is matched | AI; fuzzy text search; **fixed rules on names and versions** | Explainable, free, and the same every time. A wrong notice costs more than a missed one |
| Public repository check | Self-serve page; **a command for the curator and reviewed examples** | Half the raw hits in the test were false |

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
  content        Json               // validated: why, holdsWhen, ifYouReliedOnIt, match, instead, repository, evidence[], history[]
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

```prisma
enum NoticeAnswer { RELIED NOT_ABOUT }

model DecisionPremiseNotice {
  id              String        @id @default(cuid())
  workspaceId     String
  decisionId      String
  premiseId       String
  field           String        // "reason", "question", "outcome" or a template key
  matched         String        // the matched words, at most 120 characters
  answer          NoticeAnswer?
  note            String?       // for RELIED, 1 to 500
  answeredById    String?
  answeredByLabel String?
  answeredAt      DateTime?
  createdAt       DateTime      @default(now())
  decision        Decision      @relation(fields: [workspaceId, decisionId], references: [workspaceId, id], onDelete: Cascade)
  premise         Premise       @relation(fields: [premiseId], references: [id], onDelete: Restrict)
  answeredBy      User?         @relation(fields: [answeredById], references: [id], onDelete: SetNull)
  @@unique([decisionId, premiseId])
  @@index([premiseId, answer])
}
```

`Premise` also gains `matchingOn Boolean @default(true)`.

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
  "kind": "LICENSE",
  "why": "Teams chose Redis because they could run, change and host it freely.",
  "holdsWhen": "Redis 7.2 and earlier stay under the BSD license.",
  "ifYouReliedOnIt": "Check which version you run. If you are moving to 7.4 or later, the decision needs another look.",
  "history": [
    { "on": "2024-03-20", "text": "Redis moves version 7.4 and later to RSALv2 and SSPLv1.", "sourceUrl": "https://redis.io/blog/redis-adopts-dual-source-available-licensing/" }
  ],
  "sourceUrl": "https://redis.io/blog/redis-adopts-dual-source-available-licensing/",
  "evidence": [{ "quote": "Starting with Redis 7.4, Redis will be dual-licensed", "url": "https://redis.io/blog/redis-adopts-dual-source-available-licensing/" }],
  "match": { "names": ["redis"], "claim": ["bsd", "open source", "open-source"] },
  "instead": null,
  "repository": { "npm": ["redis", "ioredis"], "docker": ["redis"], "brokenFrom": "7.4" },
  "check": null,
  "review": { "writtenBy": "agent", "verifiedBy": "a different agent", "verifiedOn": "2027-01-02" }
}
```

- `lib/premises/schema.ts` (Zod) validates every file; a Vitest test loads the folder and fails on: a duplicate or changed number, a name that does not match its number, a missing source or evidence, `HOLDS` without `check`, `NO_LONGER` without `changedOn` unless `knownBy` is given, `writtenBy` equal to `verifiedBy`, or a `holds` premise whose end date has passed. An "archived" premise must also quote a notice, a deprecation or an advisory. Each file lists at least three sentences that must match and three that must not, and the test runs them.
- `history` entries may carry an `answer`, so a fact that turned and turned back keeps each turn. Elasticsearch: open source until 2021, not until 2024, then again.
- `kind` is END_OF_SUPPORT, RETIRED, IMAGE or LICENSE. It sets the order of work and the wording of the notice.
- `changedOn` is used only when a primary source gives the day. Otherwise `knownBy` holds the day we saw it, and the page says "No longer true, seen on 1 January 2027".
- **Import** (`server/premises/import.ts`) runs when the curator presses "Import drafts", and at the start of each sweep once that exists. The files are bundled through a generated index. New numbers become DRAFT. Changed content on a published premise updates `content` and writes EDITED with the old text, but a changed `statement` or `check` target does not apply: a new statement needs a new number. `answer` is read only when the draft is created.

### The first twenty

In the order they are written and published. "Read" means I read the source for this document; "from the test" means the test's tester did and the writer must read it again.

| No. | Statement | Answer today | Source |
| --- | --- | --- | --- |
| P-0060 | Node 20 gets security fixes | Ended 2026-04-30 | Node schedule, read |
| P-0047 | Node 18 gets security fixes | Ended 2025-04-30 | Node schedule, read |
| P-0061 | .NET 8 is supported | Ended 2026-11-10 | [.NET releases index](https://raw.githubusercontent.com/dotnet/core/main/release-notes/releases-index.json), read |
| P-0062 | ESLint 9 is supported | Ended 2026-08-06 | [ESLint](https://eslint.org/version-support/), from the test |
| P-0063 | MongoDB 5.0 is supported | Ended 2024-10-31 | [MongoDB](https://www.mongodb.com/legal/support-policy/lifecycles), from the test |
| P-0064 | MariaDB 10.6 has community support | Ended 2026-07-06 | [MariaDB](https://mariadb.org/about/maintenance-policy/), from the test |
| P-0065 | Debian 11 gets LTS security updates | Ended 2026-08-31 | [Debian](https://wiki.debian.org/LTS), from the test |
| P-0066 | `rustls-pemfile` is maintained | No. Archived August 2025; use `rustls-pki-types` | [RUSTSEC-2025-0134](https://rustsec.org/advisories/RUSTSEC-2025-0134.html), read |
| P-0067 | **Reserved, not published.** Earmark is maintained | Unclear. Hex marks 1.4.49 as no longer maintained, but 1.4.50 (2026-11-24) has no mark, and the repository is archived. The number is not reused | [Hex](https://hex.pm/packages/earmark), read |
| P-0068 | `numo-tiny_linalg` is developed | No, 2025-10-01; use Numo::Linalg Alternative | [Its README](https://github.com/yoshoku/numo-tiny_linalg), from the test; archive flag read |
| P-0069 | `serde_yaml` is maintained | No, 2024-03-25 | [Its README](https://github.com/dtolnay/serde-yaml), read |
| P-0070 | TSLint is maintained | No; use ESLint. No day found, so `knownBy` | npm registry, read |
| P-0055 | `request` is maintained | No. `knownBy` | npm registry, read |
| P-0071 | Distroless still publishes Node 22 on Debian 12 | No, 2026-02-27 | [The commit that removed it](https://github.com/GoogleContainerTools/distroless/commit/5cd38c1e6), read |
| P-0072 | Redis Stack gets maintenance releases | Ended December 2025; Redis 8 replaces it. The day is not given | [Its README](https://github.com/redis-stack/redis-stack), read |
| P-0009 | Heroku has a free tier | Ended 2022-11-28 | [Heroku](https://devcenter.heroku.com/changelog-items/2461), read |
| P-0031 | Redis is BSD licensed | Ended 2024-03-20, from 7.4 | [Redis](https://redis.io/blog/redis-adopts-dual-source-available-licensing/), read |
| P-0018 | Terraform is open source | Ended 2023-08-10, for future releases | [HashiCorp](https://www.hashicorp.com/en/blog/hashicorp-adopts-business-source-license), read |
| P-0073 | Elasticsearch has an open source license | Yes again since 2024; not from 2021 | [Elastic](https://www.elastic.co/blog/elasticsearch-is-open-source-again), read for the return. Holds, so it waits for daily checks |
| P-0052, P-0053 | Node 24, Node 22 get security fixes | Hold to 2028-04-30, 2027-04-30. They wait for daily checks | Node schedule, read |

Later: P-0003 PostgreSQL, P-0054 Valkey, P-0056 Atom.

[Redis 8 added AGPLv3 on 1 May 2025](https://redis.io/blog/agplv3/). As the mock-up says, that bears on a different statement, "Redis is open source", with its own number. P-0031 stays false.

**Images and bundles.** endoflife.date has no page for distroless or Redis Stack; I searched its list of 489 products. We find these by reading the publishers' own notices, and by going through the images that the test's projects use. No check kind can watch an image that is still published, so such a premise is published only if its publisher gives an end date, or after it has ended. A fifth check kind is on the January list.

PostgreSQL's licence file holds a year range, so it will open a finding every January. The curator answers "Not a real change".

## Checking while you write

`lib/premises/match/text.ts` is pure and runs in the browser and on the server:

```ts
type Entry = { number: number; statement: string; kind: Kind; answer: "HOLDS" | "NO_LONGER"; since: string | null;
  until: string | null; notice: string; instead: string | null; sourceUrl: string; sourceName: string; match: Match };
type Match = { names?: string[]; version?: string; ids?: string[]; context?: string[]; claim?: string[] };
type Hit = { number: number; field: string; start: number; end: number };
matchText(field: string, text: string, entries: Entry[]): Hit[];
```

**What is read.** Reasons, the title, the outcome, and the fields that state the choice: `rationale`, ADR `consequences`, RFC `summary` and `proposal`, PRODUCT `bet`, POLICY `rule`, INCIDENT `fix` and `prevention`. Left out: `alternatives`, `drawbacks`, `openQuestions`, `context`, `problem`, `motivation`, `impact`, `cause`, `scope`, `exceptions`, `successMetric`, `followUp`, the options matrix, and the quoted source. Those hold what was rejected, or how things were.

**Rules, in order:**

1. **Clean.** Remove fenced code, quoted lines and web addresses; keep the words of a link and inline code. Lower case. Positions map back to the original text.
2. **Split** into sentences and lines. Everything below works inside one sentence.
3. **Find** the premise by one of:
   - an exact identifier from `ids`, with no letter, digit or hyphen touching it: `nodejs22-debian12`, `numo-tiny_linalg`;
   - a name from `names`, as a whole word. If the premise has a `version`, the version must follow the name directly, after a space, `:`, `@` or `-`, and may have a `v`. "Node 20", "node:20-alpine" and "Node v20.11" match version 20; "Node 200" does not. A two-part version matches its patches only: "5.0.8" is 5.0.
4. **Drop open ranges:** `>=`, `^`, "at least" or "minimum" before the version; `+`, "or later", "and up" after it.
5. **Require context** when the name is also an ordinary word. `request` (P-0055) needs "npm", "dependency" or "node module" in the sentence. Atom (P-0056) has its own list.
6. **Require the claim** for a licence: the sentence must state it. "Redis for sessions" does not match P-0031. "Redis is BSD licensed" does.
7. **Drop the sentence** if it holds a word of refusal, comparison, replacement or history: not, never, no longer, instead of, rather than, unlike, versus, replace, migrate from, move away from, drop, remove, reject, used to, previously, was, had, measured, benchmark.
8. **Keep** the first hit for each premise. `NO_LONGER` gives a notice; `HOLDS` gives a "Watch this" line in reasons only.

Rule 7 will miss real cases ("Node 20 is not going away soon"). That is the trade we want. I ran a sketch of rules 1 to 7 on 27 sentences written from the test's true and false hits. The 25 meant to be right were right, and the two written as known misses were missed. That shows the rules fit together, not how often they are right in real use.

The test's other lessons become rules for the register, not for the text: no premise from an archive flag alone; no premise for one bad release of a package; a project that moved is not an ended one; where a system such as Debian supports its own copy, the premise names the upstream ("upstream PHP 8.2"). Same-owner archives and commented-out lines concern only the command.

**The list.** `GET /api/premises/match` returns the entries: published, `matchingOn`, no open finding, and for a change only after `fanOutAt`. It is public data, cached under the `premises` tag, answers with an ETag, and is fetched when a decision form opens and again every 60 s while it is open. If it fails, there are no notices and the form works as today.

**In the form.** `usePremiseNotices(fields)` matches 300 ms after typing stops. `PremiseNotice` sits under the field; the hits are not drawn inside the text. New notices are announced through one polite live region. `ReasonsField` is a new part of `DecisionFields`, used by create and edit, and by `DetailsAssumptions` in `DecisionDetailsPanel`. `ConvertPollDialog` renders the same hook and notice for its own fields. An AI draft sets the form's values, so the hook sees them.

**On save.** `createDecisionFieldsSchema` gains `reasons` (up to 10: `text`, `premise` number, optional `relyNote`) and `premiseAnswers` (`number`, `NOT_ABOUT` or `RELIED`, `note`). `decisionService.create`, `update` and `setAssumptions`:

1. create the reasons. The state comes from the premise, never from the request;
2. run `matchText` on the saved text with the list from the database;
3. write a notice for each hit, with the sent answer if there is one. Hits beyond the sent answers stay unanswered. An edit that removes the words deletes an unanswered notice and keeps an answered one;
4. for RELIED: link or add the reason as FAILED, with `acknowledgedAt` and the note.

This runs in the same transaction, after the decision is written. If matching throws, the error is captured and the decision is still saved. `/decide` and meeting lines need no change of their own, because they call `create`. The fingerprint that makes a retry safe includes the new fields.

`decision.premiseNotices` is part of the record. `decision.answerNotice({ decisionId, number, answer, note, expectedVersion })` answers later; permission is the same as for editing reasons. `decision.recheck` runs when Finalize opens.

**For the curator.** Counts by premise from `DecisionPremiseNotice` (`answer`), shown once 10 are answered. Over 20% "Not about this" puts the premise in a "Check these words" list.

**H7's API.** `POST /workspaces/{id}/decisions` calls `create`, so notices are made. The response gains `premiseNotices: [{ premise, statement, since, source }]`; the field is added by this project if H7's row 6 has merged, else it goes to the January list. H7's importer makes pages, databases and tasks, not decisions.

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
- `publish` refuses a premise that is still true until the daily checks exist (`CHECKS_LIVE`, a constant A5 turns on), because nobody would be watching it.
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

A reason linked after a confirmation is marked FAILED when it is linked, with `failedByChangeId` and the reopening's `premiseChangeId` set to the latest change, so step 2 does not see it and a later correction does. If that decision already had a reopening for the same change (unlinked, then linked again), the dialog offers "Link only".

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
| H7 | Guests see the band and notices without actions. API and webhooks: see the January list |

## APIs

| Procedure or route | Who | Notes |
| --- | --- | --- |
| `premise.search`, `premise.byNumber` | Public | Published only; fields from one `publicPremise` select |
| `premise.useTargets` | Signed in | The person's editable decisions |
| `decision.linkPremise`, `unlinkPremise` | Can edit assumptions | `{ assumptionId \| text, number, reopen }`, `expectedVersion` |
| `decision.keep` | See above | |
| `decision.answerNotice`, `decision.recheck` | Can edit assumptions; can read | See "Checking while you write" |
| `GET /api/premises/match` | Anyone | The list for the browser |
| `reasons.list` | Member | Cursor pages |
| `premiseCurator.*` | Curator | `queue`, `finding`, `confirm`, `reject`, `changeByHand`, `correct`, `drafts`, `publish`, `sendBack` |
| `GET /api/premises/v1/premises`, `/premises/[id]` | Anyone | `Access-Control-Allow-Origin: *`, GET only, ETag, `license` (`CC-BY-4.0`), `licenseUrl`, `attribution` |
| `POST /api/premises/sweep` | Scheduler | Answers `{ done, fannedOut, checked, found }` |

H7 reserves `/api/v1/[...path]`, so the open data sits under `/api/premises/v1`.

## Reviewed examples and the command

There is no route that takes a repository. `scripts/check-repository.mjs owner/repo` is for the curator, from a terminal, with their own `gh` sign-in. It reads the default branch through `api.github.com`, and prints hits marked UNREVIEWED. It writes nothing unless given `--out`.

`lib/premises/match/repo.ts` holds its rules, carried over from the test:

| Rule | Stops |
| --- | --- |
| Read manifests and workflows with a parser, never by text search | Commented-out lines |
| Report exact versions. Ignore open lower bounds | `"node": ">=18"` |
| Report a deprecated package only if every release that satisfies the range is deprecated | One bad release |
| An archive counts only with a notice, a deprecation or an advisory | Small finished libraries, and projects that moved |
| Ignore links to the same owner's repositories | Planned merges of their own projects |
| In a record, run the text rules above, after reading its status and amendments; skip superseded records | Options rejected, replaced, or only cited |
| For a system's own package, use the system's date | PHP 7.3 on Debian |
| Licence changes only where a record states the licence | Every Terraform user |
| Version lists in test matrices are reported last, as "may be on purpose" | Deliberate old versions |

The 59 hits in the test's `findings.json` become fixtures: path, line and evidence, without repository names. The withdrawn Earmark hit is one that must be dropped: 1.4.50 satisfies the range and is not deprecated.

**Examples.** `premises/examples.json` holds the totals, `maintainersAsked` (`{ on: "2027-01-01", maintainers: 4, findings: 4 }`) and up to three entries: `{ text, foundOn, reviewedBy, reviewedOn, named: false, agreedBy: null }`. A file test fails on a missing review, a repository address while `named` is false, or totals that do not add up. `reviewedBy` is the curator. The author approved showing the totals, without project names, on 2027-01-01. They have since been corrected to 5 and 2, and **the file is not added until the author OKs the new numbers.** The three entries stay empty until the curator has reviewed each one. The line about maintainers is written from `maintainersAsked`, so it can only say how many were written to and about how many findings.

**Messages to maintainers** are drafted outside this repository, next to the test's report. With the author's approval, four were sent on 2027-01-01, for four of the five findings. No other agent contacts anyone.

## Live updates

| Change | Notice | Refetches |
| --- | --- | --- |
| Reopened, corrected | `decision.reopened` (`w`, `d`) | Record, lists, Home, health, graph, timeline, reasons |
| Kept, linked | `decision.kept`, `decision.updated` | The same |
| Notice answered | `decision.updated` | The record |
| Finding opened or settled | `premise.curator` (`u`), one per curator | Curator queue, Home card |
| Public page | None: signed-out visitors have no channel | The page asks for its JSON with `If-None-Match` every 60 s while visible |

Notices hold ids only, as today.

## Security and privacy

- Curator rights never come from a role, a database field or a request. An empty or malformed `PREMISE_CURATORS` means nobody.
- Public routes read through one select without drafts, findings' raw values, curators or counts. A test compares the JSON's keys with a fixed list.
- Premise text is rendered as text. Links must be `https:` and open with `rel="noopener"`.
- Unsaved text is matched in the browser and sent nowhere. The matched words are saved with the decision, under its permissions, and are not in logs. The curator's counts hold no text.
- Examples name no project until its maintainer agrees.
- Fan-out reads across workspaces. It is a system job like the other sweeps; it returns counts only. H7's membership markers apply where it reads members.
- The client secret is sent only to `api.github.com` and never in an address.

## Performance

Public pages use `unstable_cache` with the tag `premises` and expire on publish, confirm, correct, import and (once per sweep) new check dates. 100 premises mean about 100 outside requests a day. Matching compiles each entry once; the target is 10 ms for 5,000 characters and 300 entries, and a benchmark test records it. Fan-out: one transaction of about 8 statements per decision; at 150 ms each, 1,000 decisions take 150 s, four calls. This is an estimate; the integration test records the real time.

## Alternatives considered

- **endoflife.date as the source.** Good data, but second-hand. We read each project's own schedule; where a project publishes only a web page, the date is stored with that page as the source and checked by date alone.
- **Scraping announcement pages.** They change without meaning. Left out.
- **Git history as the audit log.** Shows what an agent merged, not what a person confirmed.
- **Reopening at once.** No way to take back a slip.
- **Matching by AI, or the H6 check.** It would catch more and explain less, would need a key, and would send text out. The two stay side by side.
- **Blocking Finalize until notices are answered.** People would answer without reading.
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
| FR-51 to FR-56 | Vitest `lib/premises/match/repo.test.ts`, `examples.test.ts` | The 59 hits: 5 kept, 30 dropped (the 29 false and the withdrawn one); no name or address in an example; `/premises/check` is a 404 |
| FR-57 to FR-67 | Vitest `lib/premises/match/text.test.ts`, `PremiseNotice.test.tsx`, `ReasonsField.test.tsx`; Playwright `e2e/premises/writing.spec.ts` | Each file's own sentences; every rule; the 29 false hits written as sentences; the three answers by keyboard; no request while typing; 360 px |
| FR-60 to FR-62, FR-68 to FR-71 | `server/api/premise-writing.integration.test.mjs` | Create by form, comment, message, page, poll, draft, `/decide` and meeting lines; a sent state is ignored; a matcher that throws; retry; finalize with open notices |
| FR-63 | The same | Confirm, then undo inside the hold: never in the list |
| FR-72 | The same | Two numbers; switching off |
| NFR-1 | Playwright `e2e/premises/reopened.spec.ts` | Confirm in one browser, run the sweep with the clock moved, watch the record, Home and lists change in another; keep it; the marker goes |

`test:premises-api` joins the "horizons-1" shard in `scripts/ci-backend.mjs`. CI never calls GitHub or npm.

## Rollout

1. Merge row 1, then the parallel rows, then the finish row.
2. **Setup by the author:**
   - Turn on two-step sign-in (Settings > Security).
   - Copy the Account ID from Settings > Account and add `PREMISE_CURATORS` in Vercel, Production, with that value. It is not a secret. Redeploy.
   - For the second release, nothing else. The sweep uses the existing `DIGEST_RUN_SECRET`; GitHub reads use the sign-in client id and secret.
3. **First release**, on the author's word: `migrate-production.yml` with `20270105_public_premises`, then deploy. The author opens `/premises/curate`, imports the drafts with one press, and publishes those that are no longer true. Notices start with the first one. `/premises` shows "The first premises are being checked" until then, and the landing page links to it only then.
4. **Second release:** the daily checks and reopening. The sweep's first run sets baselines. Then the author publishes premises that are still true.
5. **Backing out:** turn `matchingOn` off for a premise, or remove the list route, and notices stop; the form goes on. Disable the workflow to stop checks and reopening. Unset `PREMISE_CURATORS` to freeze answers. The migration is additive. Open markers can still be closed with Keep.

## Delivery plan

Rows marked **Now** need nothing from H7. "After 456" means after H7's foundation pull request merges, not all of H7. One issue, branch and worktree per row; merge one at a time when every check passes.

| # | Row | Owns | Covers | Starts |
| --- | --- | --- | --- | --- |
| A1 | Premise files, schema, and the first 30 in the order above | `apps/commons/premises/*`, `lib/premises/schema.ts`, `name.ts` (the name), file tests | FR-1, FR-10 | **Now** |
| A3 | Matching text, matching a repository, the curator's command | `lib/premises/match/*`, `scripts/check-repository.mjs`, fixtures from the test | FR-55, FR-56, FR-65, FR-66, NFR-12 | **Now** |
| A13a | The notice and the reasons field, on sample data | `components/premises/writing/*` | FR-58 to FR-60, FR-64, FR-67, NFR-13 | **Now** |
| A2 | Checks and the HTTP client, pure | `server/premises/http.ts`, `server/premises/checks/*` | FR-12, FR-13, NFR-6 | **Now**. Second release |
| A4 | Foundation: schema, migration, validators, curator guard, live, notification and activity kinds, stub routers, slots | `prisma/*`, `packages/validators/src/premise.ts`, `decision.ts` (`reasons`, `premiseAnswers`), `live.ts`, `server/env.ts`, `server/premises/curator.ts`, stubs | Data model | After 456 |
| A6 | The curator's screen: import, publish, change by hand, undo, counts. Findings are a list that stays empty until A5 | `server/premises/{import,curator.service}.ts`, `app/(workspace)/premises/curate/*`, `components/premises/curate/*`, Account ID line | FR-17 to FR-28, FR-72 | After A4 |
| A13b | Notices in every way of writing a decision | `server/premises/writing.ts`, `app/api/premises/match`, edits to `decision.service`, `decision-details.service`, `CreateDecisionForm`, `decisionFields`, `DecisionDetailsPanel`, `ConvertPollDialog`, the finalize dialog, the record's notice slot; linking and unlinking | FR-29 to FR-32, FR-57 to FR-71 | After A3, A4, A13a. Merges after H7's Permissions row, which edits finalize |
| A7 | Public pages, and the examples block | `app/(marketing)/premises/*`, `app/(workspace)/premises/use`, `components/premises/public/*`; `/premises/use` and `/premises/curate` in the `proxy.ts` matcher | FR-2 to FR-9, FR-51 to FR-54 | Layout **now**; data after A4 |
| A12a | Finish of the first release | axe, two-browser tests, export and erasure of notices, Security and Features copy, changelog, `docs/how-to-do-devops.md` | The rest of release one | After A6, A7, A13b |
| A5 | Daily checks, findings, the sweep and its workflow | `server/premises/{sweep,findings}.ts`, `app/api/premises/sweep`, `.github/workflows/premises-sweep.yml` | FR-11 to FR-16 | After A2, A4 |
| A8 | Reopening | `server/premises/fan-out.ts`, `decision-reopening.service.ts`, edits to `follow-through` and `supersede`, `ReopenedBand`, `KeepDialog` | FR-33 to FR-42 | After A5, A13b |
| A9 | Everywhere else | Home, notifications, lists, search, health, timeline, graph, ADR, catch-up | FR-43 to FR-47 | After A4; merges after A8 |
| A10 | Reasons page and "What we rely on" | `app/(workspace)/workspace/[workspaceId]/reasons/*`, `server/premises/reasons.service.ts` | FR-48, FR-49 | After A8 |
| A11 | Withdrawn: the self-serve repository check. Its number is not reused | | | |
| A14 | Open data | `app/api/premises/v1/*` | FR-50 | After A4. Cut first |
| A12b | Finish of the second release | Export and erasure of reopenings, tests, copy | The rest | Last |

**First release, and the launchable subset:** A1, A3, A4, A6, A7, A13a, A13b, A12a. If even that is too much, `/premises` pages (A7) can follow a few days later: notices link to the source, and need no page of ours.

**Second release:** A2, A5, A8, A9, A12b. **Cut in this order:** A14, A10, the examples block.

If the redesign is late, every row uses the current components and tokens; the redesign re-themes them.

## January list

- A self-serve repository check, only if maintainers' replies to the four messages say that it taught them something.
- A fifth check kind for images and bundles: is this tag still being published?
- Check decisions that already exist, once, with the results shown to their owners first.
- Notices in discussions, comments and pages before anything is proposed.
- `premiseNotices` in H7's API if its row 6 came later.
- Reopen by hand, and reopen from a private reason that failed on a revisit.
- Withdraw a premise; replace one number with another.
- Check settled premises for "true again".
- `reopenedAt` and premise numbers in H7's public API; `decision.reopened` and `decision.kept` webhooks.
- More schedules for end dates (Python, PostgreSQL, Ubuntu); more registries (PyPI, crates.io, Hex).
- Follow a premise by email or feed without a decision.
- A public list of curators, when there is more than one and they agree.
- An own domain.
