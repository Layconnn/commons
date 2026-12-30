# TDD: Knowledge (Horizon 4)

Status: approved for build 2026-12-30 (decisions taken under the author's delegation). Issues are created per Delivery plan row.

## Context

- [PRD](./PRD.md) and [FRD](./FRD.md), approved for build 2026-12-30. Deadline: H4 is built on 1 January 2027 by about twelve agents in parallel. The design is shaped for that: **row 1 lands every schema change, validator, the shared editor schema, the document store, stub routers with final inputs, cross-row stubs, live kinds and rules, and the marked slot lists in shared files**; rows 2 to 11 each own separate files and can be built at the same time; row 12 closes with export, erasure and the landing pages.
- **Depends on H3 row 1** (`20261231_real_time`): the notice scope flag `s: "p"` and `channelsFor` honouring it, the capability map in `signAblyTokenRequest`, `useLiveConnection()` in `LiveProvider.tsx`, and the `t`/`p` notice fields. H4 row 1 starts from a `dev` that contains it. H4 does not depend on any other H3 row.
- **Code involved:**
  - `prisma/schema.prisma`: `Workspace`, `WorkspaceMember` (`@@unique([workspaceId, userId])`), `Discussion`, `Comment`, `Decision` (H2: `sourceCommentId`, `sourceQuote`, `sourceDiscussionTitle` required, the `Decision_source_scope_check` CHECK; H3 adds `sourceMessageId`, `sourceConversationId`, `sourcePollId`; `idempotencyKey` unique), `DecisionReview`, `Notification` (`dedupeKey` unique, `metadata`), `NotificationType`, `ActivityEvent` with `ActivityKind` and `ActivitySubjectType`, `Attachment` (`Attachment_target_check`, `DeletedFile` trigger), `SavedItem` (one nullable target per row, `@@unique([userId, <target>])`), `UserPreference` (`mutedKinds`, `timeZone`).
  - Live updates: `packages/validators/src/live.ts` (`LIVE_KINDS`, `liveNoticeSchema`, `channelsFor`), `server/live/publish.ts` (`emitLive`, `withLiveChanges`, `publishChanges`), `server/live/drivers.ts` (`LiveDriver.publish(batches)`, `createAblyDriver` over the REST `/messages` batch endpoint with `clientType=server`, `signAblyTokenRequest`, `createLocalDriver` over Redis pub/sub with `LOCAL_PREFIX`, `revokeUser`), `server/live/token.ts` (`liveChannelsFor`, `liveToken`), `server/live/personal.ts` (`emitPersonalChange`), `server/live/fromActivity.ts` (`noticeFromActivity`), `app/api/live/stream/route.ts` (local driver SSE), `lib/live/rules.ts` (`LiveTarget`, shared target lists such as `decision`, `discussionThread`, `pulse`), `components/live/LiveProvider.tsx`, `lib/live/useLiveThread.ts`.
  - Services: `decision.service.ts` (`decisionService.create` validates the source and writes `DECISION_PROPOSED`), `decision-review.service.ts`, `activity.service.ts` (`recordActivity`, `memberLabel`), `notification.service.ts` (`NotificationEvent`, `planNotificationDeliveries`), `notification.preferences.ts` (`applyNotificationPreferences`, `ABOUT_YOU`), `server/queue/notification.processor.ts`, `home.service.ts` (`NeedKind`, `NeedItem`, `rankNeeds`, `homeService.needsYou`), `search.service.ts` (`buildTsQuery`, one `UNION ALL` over generated `searchVector` columns with `ts_headline` snippets), `saved.service.ts`, `account.service.ts` (`exportData`, `eraseClosedAccounts`, `FORMER_MEMBER`), `workspace.service.ts` (`addMember`, `removeMember`, `leave`), `workspace.access.ts` (`getMembershipRole`, `requireWorkspaceAction`), `workspace.permissions.ts` (`canManageDecisions`, `WORKSPACE_ACTIONS`), `server/services/files/attachment.service.ts` and `storage.ts`, `server/utils/mentions.ts`, `server/utils/scheduler-auth.ts` (`DIGEST_RUN_SECRET`), `server/middleware/rateLimit.ts` (`createRateLimitGuard`), routers in `server/api/routers/*.router.ts` with the local `limited()` helper, joined in `server/api/root.ts`.
  - Client: `components/workspace/WorkspaceNavigation.tsx` (H2 and H3 slot lists), `components/shell/WorkspaceAppShell.tsx`, `components/common/MentionTextarea.tsx`, `MarkdownField.tsx`, `Markdown.tsx`, `UserAvatar.tsx`, `components/files/AttachmentComposer.tsx` and `useUploader`, `hooks/useAttachments.ts`, `components/discussion/EditHistory.tsx` (history dialog pattern), `lib/word-diff.ts`, `components/decision/CreateDecisionForm.tsx` (reads `?fromComment=&quote=`; H3 adds `?fromMessage=` and `?fromPoll=`), the decision record `app/(workspace)/workspace/[workspaceId]/decisions/[decisionId]/page.tsx`, `components/home/HomePage.tsx`, `components/command/CommandPalette.tsx` and `commandItems.ts`, `components/search/SearchPage.tsx`, `components/activity/RecentActivity.tsx`.
  - Scheduling: `.github/workflows/daily-digest.yml` calls secret-protected routes (`/api/digest/run`, `/api/decisions/reminders`); the repository is public, so GitHub Actions minutes are free.
  - Environment: `server/env.ts` (`JWT_SECRET`, `ABLY_API_KEY`, `LIVE_DRIVER`: `ably` in production, `local` in development and CI; `DIGEST_RUN_SECRET`; R2 variables).
- **Facts the design rests on:**
  - Live notices carry ids, never content; tabs refetch through checked queries. A notice with `w` reaches every member of the workspace; with `s: "p"` (H3) only the listed user.
  - Browser tokens list exact channels; Ably's free plan allows 200 concurrent channels and 64 KB messages.
  - Every activity event becomes a live notice automatically; other changes call `emitLive` themselves.
  - The CI live driver is `local`, so collaborative editing must also work without Ably.
  - Vercel Functions are short-lived: no in-memory document can be kept between requests, so every request loads the page's state from Postgres.

## Design overview

H4 adds one record, the **page**, and builds every feature on it through the existing patterns (service + router + validators + live notice + rule):

- **Pages** (`Page`) form a tree per workspace (`parentId`, fractional `position`), with access (`WORKSPACE`, `LOCKED`, `PRIVATE`), an owner, trash and verification fields. A **database** is a page of kind `DATABASE` with a property schema; its **rows** are pages with `databaseId` and a `properties` JSON object.
- **Content is a Yjs document** bound to Tiptap through the open-source Collaboration extension, from the first keystroke, even for a single editor. The server stores it as a compacted snapshot (`Page.docState`) plus an append-only update log (`PageUpdate`), and is the only writer.
- **Derived data.** After changes, the server turns the document into ProseMirror JSON (`contentJson`), plain text (search), and two projections: `PageReference` (links, embeds, mentions; powers backlinks and "Decisions from this page") and `PageTask` (to-dos; powers action items). The document is the truth; projections are rebuilt from it, so they can never drift.
- **Server edits** (inserting a decision embed after a proposal, ticking an action item from "Needs you", restoring a version, rewriting mentions at erasure) go through the same store as browser changes: load, edit in a Yjs transaction, append the diff as an update, relay, derive.
- **Collaboration.** Browsers push batched Yjs updates to `pageDoc.push`; the server validates, stores and relays them encrypted on a page channel `doc:<pageId>` that the browser's live token grants while the page is open. Cursors (Yjs awareness) are published by browsers on that channel. Without Ably, the local driver or polling carries the same messages.
- **Comments** are anchored with Yjs relative positions plus a quote, so they never change the document.
- **History** keeps compressed snapshots (`PageVersion`) and compares them block by block using block ids.
- **Commons' edge:** `Decision` gains `sourcePageId` and `sourcePageBlockId`; decision embeds render the live record; meeting notes become proposals and follow-ups linked to decisions.

### Why Yjs through Commons' server, relayed over Ably

| Option | Cost and setup | Fit | Verdict |
| --- | --- | --- | --- |
| **Yjs + server push + Postgres log + Ably page channels** | $0; no new account; reuses Ably, Postgres, the local driver | Server is authoritative and validates every change; CRDT tolerates reordering and loss on the relay (gaps are pulled); about 100 to 300 ms latency | **Chosen** |
| Yjs + content-free notices + pull per change | $0 | Every change costs one request per viewer and a round trip (300 to 600 ms) | Kept as the path for changes over 60 KB and as the polling fallback |
| Cloudflare Workers + Durable Objects (y-partyserver) | Free plan includes SQLite-backed Durable Objects, but needs a Cloudflare account, a Worker deployment, shared-secret auth and a second store synced back to Postgres | Lowest latency (one WebSocket per page) | January list, optional transport (setup below) |
| Hocuspocus or y-websocket on a Node host | Needs an always-on server (no reliable free host) | Good | Rejected for $0 |
| WebSockets in Vercel Functions | Each connection holds a function; instances do not share documents, so a relay is still needed | Partial | Rejected for now |
| Tiptap Cloud, Liveblocks, PartyKit hosted | Paid or third-party storage of content | Good | Rejected (budget, privacy) |
| ProseMirror collab (steps + central rebasing) | $0 | Needs a single ordered authority per page and rebasing on every client | Rejected: Yjs is what Tiptap's open-source Collaboration uses |

**Why browsers publish cursors but not changes.** Changes must be stored before anyone relies on them, checked for edit access, and validated against the schema; that needs the server. Cursors are ephemeral, harmless if wrong, and frequent; sending them through the server would double invocations for nothing. Browsers ignore document changes on the channel unless the Ably message has no `clientId` (the server publishes with the API key, so its messages carry none; browser messages always carry their token's `clientId`).

**Why encrypt on the relay.** Page content is the most sensitive data in Commons. Encrypting with a per-page key derived on the server (`HKDF-SHA256(JWT_SECRET, salt "commons-doc-v1", info pageId)`, AES-256-GCM with a random 12-byte IV per message) costs one Web Crypto call per message and keeps Ably a carrier of ciphertext. Keys are handed to readers by `pageDoc.session` after the access check. Rotating `JWT_SECRET` only changes keys for new sessions.

### Why derived projections, not parsing at read time

Backlinks, "Decisions from this page", action items and search must be indexed queries. Deriving once after changes (at most every 3 seconds per page, plus a sweep) keeps reads cheap and keeps the document the single truth: a link removed from the text disappears from the projection on the next derive.

### Why comments are anchored, not marks

Marks would be document edits: readers of locked pages could not comment, history and diffs would fill with comment noise, and deleting a thread would edit the page. A thread stores Yjs relative positions for its range (stable through concurrent edits) and the quote; if the positions collapse (text deleted, or restored as new text) the client re-anchors by finding the quote in the original block, then anywhere in the page; otherwise the thread is Detached.

## Data model

One additive migration, `20270101_knowledge`:

```prisma
enum PageKind { DOC DATABASE }
enum PageAccess { WORKSPACE LOCKED PRIVATE }
enum PageRefKind { PAGE_LINK DECISION_EMBED DECISION_LINK DISCUSSION_LINK MENTION }
enum PageVersionKind { AUTO NAMED BEFORE_RESTORE RESTORE }
enum DatabaseViewType { TABLE BOARD }

// NotificationType gains PAGE_MENTION, PAGE_COMMENT, PAGE_TASK_ASSIGNED, PAGE_VERIFICATION_DUE.
// ActivityKind gains PAGE_CREATED, PAGE_ARCHIVED, PAGE_RESTORED, PAGE_VERIFIED, PAGE_VERSION_NAMED,
//   DATABASE_CREATED, DECISION_PROPOSED_FROM_PAGE.
// ActivitySubjectType gains PAGE.

model Workspace {
  // ...existing fields
  pages Page[]
}

model Decision {
  // ...existing, H2 and H3 fields
  sourcePageId      String?   // proposed from a page (FR-30) or from meeting notes (FR-66)
  sourcePageBlockId String?   // the block the quote came from; sourceQuote holds the quote
  sourcePage        Page?     @relation("DecisionSourcePage", fields: [sourcePageId], references: [id], onDelete: SetNull)
  @@index([sourcePageId])
}

model Notification {
  // ...existing and H3 fields
  pageId String?
  page   Page?   @relation(fields: [pageId], references: [id], onDelete: SetNull)
  @@index([recipientUserId, pageId, readAt])
}

model Attachment {
  // ...existing and H3 fields
  pageId String?
  page   Page?   @relation(fields: [pageId], references: [id], onDelete: Cascade)
  @@index([pageId])
}

model SavedItem {
  // ...existing fields
  pageId String?
  page   Page?   @relation(fields: [pageId], references: [id], onDelete: Cascade)
  @@unique([userId, pageId])
}

model Page {
  id                  String     @id @default(cuid())
  workspaceId         String
  kind                PageKind   @default(DOC)
  parentId            String?    // null: top level (or a database row)
  databaseId          String?    // set on database rows; parentId is then null
  position            String     // fractional index among siblings (or rows)
  title               String     @default("")   // 0 to 200
  icon                String?    // one emoji
  access              PageAccess @default(WORKSPACE)
  createdById         String?
  createdByLabel      String
  ownerId             String?
  // Templates (FR-23 to FR-26)
  isTemplate          Boolean    @default(false)
  templateDescription String?    // up to 200
  fromTemplate        String?    // built-in key ("proposal") or a template page id
  // Document (TDD, Document store)
  docState            Bytes?     // Yjs update encoding of the compacted state
  docSeq              Int        @default(0)  // last update seq folded into docState
  lastSeq             Int        @default(0)  // last update seq accepted
  derivedSeq          Int        @default(0)  // last seq reflected in contentJson and projections
  derivedAt           DateTime?
  contentJson         Json?      // ProseMirror JSON, derived
  plainText           String     @default("")  // derived, up to 200,000
  wordCount           Int        @default(0)
  pendingEditorIds    String[]   @default([])  // authors since the last version
  lastVersionAt       DateTime?
  lastEditedAt        DateTime?
  lastEditedById      String?
  lastEditedLabel     String?
  // Databases (FR-44 to FR-51)
  dbSchema            Json?      // DATABASE: { properties: [{ id, name, type, options?, format? }] }
  properties          Json?      // rows: { [propertyId]: value }
  // Verification (FR-59 to FR-63); dates at 00:00 UTC of the chosen day, as in H2
  verifiedAt          DateTime?
  verifiedById        String?
  verifiedByLabel     String?
  verifiedUntil       DateTime?
  verificationNotifiedFor DateTime?   // the verifiedUntil a due notification was sent for
  editorsSinceVerified String[] @default([])
  // Trash (FR-8, FR-9)
  archivedAt          DateTime?
  archivedById        String?
  archiveRootId       String?    // the page the member trashed; restore brings back its subtree
  createdAt           DateTime   @default(now())
  updatedAt           DateTime   @updatedAt
  workspace           Workspace  @relation(fields: [workspaceId], references: [id], onDelete: Cascade)
  parent              Page?      @relation("PageTree", fields: [parentId], references: [id], onDelete: Cascade)
  children            Page[]     @relation("PageTree")
  database            Page?      @relation("DatabaseRows", fields: [databaseId], references: [id], onDelete: Cascade)
  rows                Page[]     @relation("DatabaseRows")
  createdBy           User?      @relation("PageCreator", fields: [createdById], references: [id], onDelete: SetNull)
  owner               User?      @relation("PageOwner", fields: [ownerId], references: [id], onDelete: SetNull)
  updates             PageUpdate[]
  versions            PageVersion[]
  editors             PageEditor[]
  references          PageReference[] @relation("ReferenceFrom")
  referencedBy        PageReference[] @relation("ReferenceToPage")
  tasks               PageTask[]
  threads             PageCommentThread[]
  views               DatabaseView[]
  sourcedDecisions    Decision[] @relation("DecisionSourcePage")
  attachments         Attachment[]
  savedItems          SavedItem[]
  notifications       Notification[]
  searchVector        Unsupported("tsvector")? @default(dbgenerated())
  @@unique([workspaceId, id])
  @@index([workspaceId, parentId, position])
  @@index([databaseId, position])
  @@index([workspaceId, lastEditedAt(sort: Desc)])
  @@index([createdById, access])
  @@index([ownerId])
  @@index([searchVector], type: Gin)
}

model PageUpdate {
  id        BigInt   @id @default(autoincrement())
  pageId    String
  seq       Int
  update    Bytes    // one Yjs update (up to 1 MB)
  userId    String?  // null for system edits and after erasure
  nonce     String   // client batch id: retries return the stored seq
  createdAt DateTime @default(now())
  page      Page     @relation(fields: [pageId], references: [id], onDelete: Cascade)
  @@unique([pageId, seq])
  @@unique([pageId, nonce])
}

model PageEditor {
  pageId      String
  workspaceId String
  userId      String
  addedById   String?
  createdAt   DateTime        @default(now())
  page        Page            @relation(fields: [pageId], references: [id], onDelete: Cascade)
  // Leaving the workspace removes the editor rows with it (FR-6, FR-73).
  membership  WorkspaceMember @relation(fields: [workspaceId, userId], references: [workspaceId, userId], onDelete: Cascade)
  @@id([pageId, userId])
  @@index([userId])
}

model PageReference {
  id                 String      @id @default(cuid())
  workspaceId        String
  pageId             String      // the page whose content holds the reference
  blockId            String
  kind               PageRefKind
  targetKey          String      // "<kind>:<id>", for uniqueness
  targetPageId       String?
  targetDecisionId   String?
  targetDiscussionId String?
  targetUserId       String?
  snippet            String      // the block's text, first 140 characters
  createdAt          DateTime    @default(now())
  page               Page        @relation("ReferenceFrom", fields: [pageId], references: [id], onDelete: Cascade)
  targetPage         Page?       @relation("ReferenceToPage", fields: [targetPageId], references: [id], onDelete: Cascade)
  @@unique([pageId, blockId, targetKey])
  @@index([targetPageId])
  @@index([targetDecisionId])
  @@index([targetUserId])
}

model PageTask {
  id            String    @id @default(cuid())
  workspaceId   String
  pageId        String
  blockId       String
  text          String    // up to 500, mentions and chips as text
  assigneeId    String?   // first member mentioned
  dueOn         DateTime? // first date chip, 00:00 UTC
  checked       Boolean   @default(false)
  checkedAt     DateTime?
  decisionId    String?   // "Follow-up for" (stored as the taskItem's decisionId attribute)
  notifiedAssigneeId String? // who PAGE_TASK_ASSIGNED was last sent to
  seenAt        DateTime? // the assignee opened the page or My action items since assignment
  createdAt     DateTime  @default(now())
  updatedAt     DateTime  @updatedAt
  page          Page      @relation(fields: [pageId], references: [id], onDelete: Cascade)
  @@unique([pageId, blockId])
  @@index([assigneeId, checked, dueOn])
  @@index([decisionId])
}

model PageCommentThread {
  id             String    @id @default(cuid())
  workspaceId    String
  pageId         String
  blockId        String?
  quote          String    // up to 300
  anchorStart    String?   // base64 Yjs RelativePosition
  anchorEnd      String?
  resolvedAt     DateTime?
  resolvedById   String?
  resolvedByLabel String?
  createdById    String?
  createdByLabel String
  createdAt      DateTime  @default(now())
  updatedAt      DateTime  @updatedAt
  page           Page      @relation(fields: [pageId], references: [id], onDelete: Cascade)
  comments       PageComment[]
  @@index([pageId, resolvedAt])
}

model PageComment {
  id          String    @id @default(cuid())
  threadId    String
  workspaceId String
  authorId    String?
  authorLabel String
  body        String    // 1 to 4,000 Markdown; "" once deleted
  editedAt    DateTime?
  deletedAt   DateTime?
  createdAt   DateTime  @default(now())
  thread      PageCommentThread @relation(fields: [threadId], references: [id], onDelete: Cascade)
  author      User?     @relation("PageCommentAuthor", fields: [authorId], references: [id], onDelete: SetNull)
  @@index([threadId, createdAt])
  @@index([authorId])
}

model PageVersion {
  id             String          @id @default(cuid())
  workspaceId    String
  pageId         String
  kind           PageVersionKind
  name           String?         // NAMED: 1 to 80
  seq            Int             // the page's lastSeq when kept
  title          String
  state          Bytes           // gzip of the Yjs state
  editorIds      String[]        // authors since the previous version
  editorLabels   String[]
  createdById    String?
  createdByLabel String
  createdAt      DateTime        @default(now())
  page           Page            @relation(fields: [pageId], references: [id], onDelete: Cascade)
  @@index([pageId, createdAt(sort: Desc)])
}

model DatabaseView {
  id            String           @id @default(cuid())
  workspaceId   String
  databaseId    String
  name          String           // 1 to 60
  type          DatabaseViewType @default(TABLE)
  filters       Json             @default("[]")  // [{ propertyId, op, value }]
  sorts         Json             @default("[]")  // [{ propertyId, direction }]
  groupBy       String?          // BOARD: property id
  hidden        String[]         @default([])
  cardProps     String[]         @default([])
  position      String
  createdById   String?
  createdAt     DateTime         @default(now())
  updatedAt     DateTime         @updatedAt
  database      Page             @relation(fields: [databaseId], references: [id], onDelete: Cascade)
  @@index([databaseId, position])
}
```

Hand-written SQL in the migration:

- **CHECKs:** `Page`: `char_length("title") <= 200`; `char_length("plainText") <= 200000`; `"kind" = 'DATABASE'` iff `"dbSchema" IS NOT NULL`; `"databaseId" IS NULL OR "parentId" IS NULL`; templates are never private or database rows (`NOT "isTemplate" OR ("access" <> 'PRIVATE' AND "databaseId" IS NULL)`); verification is all set or all null; private pages carry no verification. `PageComment`: `char_length("body") <= 4000`. `PageVersion`: `"kind" <> 'NAMED' OR "name" IS NOT NULL`. `PageReference`: exactly one target column set, matching its kind.
- **Relaxed CHECKs:** drop and re-add `Attachment_target_check` with `pageId` added (exactly one target). Drop and re-add `Decision_source_scope_check` so a decision's source is exactly one of: a discussion (optionally with a comment), a message (H3), a poll (H3), or a page (`sourcePageId` set, `sourceDiscussionId`, `sourceCommentId`, `sourceMessageId` and `sourcePollId` null). Row 1 copies H3's expression and adds the page branch.
- **Search:** `Page.searchVector` generated as `setweight(to_tsvector('simple', coalesce("title", '')), 'A') || setweight(to_tsvector('simple', left(coalesce("plainText", ''), 100000)), 'B')` with its GIN index (the same `simple` configuration as the other vectors).
- **Partial indexes:** `Page("workspaceId", "verifiedUntil") WHERE "verifiedUntil" IS NOT NULL AND "archivedAt" IS NULL`; `Page("lastEditedAt") WHERE "derivedSeq" < "lastSeq"` (sweep catch-up); `Page("archivedAt") WHERE "archivedAt" IS NOT NULL` (purge); `Page("workspaceId") WHERE "isTemplate"`.
- **No backfill.** Existing workspaces start with no pages.

## APIs

All procedures are `protectedProcedure` behind `limited(routeKey, n)` (NFR-9 budgets) and `execute(...)`, inputs from `@repo/validators`. Row 1 registers every router in `root.ts` with its final inputs; each procedure throws `SERVICE_UNAVAILABLE` until its row fills it (the H2 and H3 pattern), except where marked **complete in row 1**.

| Router (file) | Procedures | Row |
| --- | --- | --- |
| `page` (`page.router.ts`) | `tree` (workspace tree and my private pages, two levels plus expanded ids), `children`, `list` (browser filters, cursor), `get` (meta, breadcrumbs, permissions for the viewer, counts), `create` (parent, kind DOC, optional template), `update` (title, icon), `move`, `setAccess`, `setEditors`, `setOwner`, `trash`, `restore`, `purge`, `markSeen` | 2 |
| `pageDoc` (`page-doc.router.ts`) | `session` (state, seq, canEdit, key, channel, transport), `push`, `pull` — **complete in row 1**; `awareness` (local-driver relay of cursor updates) | 1 and 9 |
| `pageTemplate` (`page-template.router.ts`) | `list` (built-in and workspace), `preview`, `saveFromPage`, `update` (name, description), `delete`, `createPage` | 4 |
| `pageLink` (`page-link.router.ts`) | `backlinks`, `decisionsFrom`, `forDecision` (decision record "Pages"), `embeds` (decision cards for a page, batched), `pickTargets` (the `[[` picker over pages, decisions and discussions) | 5 (`pickTargets`: 3) |
| `pageComment` (`page-comment.router.ts`) | `list`, `counts`, `create`, `reply`, `edit`, `delete`, `resolve`, `reopen` | 6 |
| `pageHistory` (`page-history.router.ts`) | `list`, `get` (version content as JSON), `diff`, `name`, `restore` | 7 |
| `database` (`database.router.ts`) | `create`, `get` (schema, views), `updateSchema` (add, rename, reorder, retype, delete property; options), `rows` (view id or ad hoc filters and sorts, cursor, 100), `addRow`, `setCell`, `moveRow`, `createView`, `updateView`, `deleteView`, `reorderViews` | 8 |
| `pageVerify` (`page-verify.router.ts`) | `verify`, `remove` | 10 |
| `meeting` (`meeting.router.ts`) | `items` (decision lines, action items, attendees), `propose` (block ids, reviewers, idempotent), `setFollowUp` | 11 |
| `pageTask` (`page-task.router.ts`) | `mine`, `setDone`, `forDecision` (decision record "Follow-ups") | 11 |
| `decision` (existing) | `create` accepts `sourcePageId` + `sourcePageBlockId` + `sourceQuote` as a fourth source kind | 1 (validation), 5 (embed insertion) |
| `search` (existing) | `query` accepts type `PAGE` | 2 |
| `live` (existing) | `token` accepts `docs` (up to 3 page ids open in the tab) | 1 |
| Route `app/api/pages/checkpoint/route.ts` | POST beacon on `pagehide` (same-origin cookie auth): derive now and end the editing session | 1 |
| Route `app/api/pages/sweep/route.ts` | POST with `DIGEST_RUN_SECRET`: derive catch-up, session-end versions, then each row's sweep step (slot list), for up to 45 seconds; answers `{ done }` | 1 (+ slots 2, 7, 10) |
| Route `app/api/pages/[pageId]/export/route.ts` | GET: `?format=md` for a page, `?format=csv` for a database; reader access | 12 |

Output types row 1 writes in `packages/validators/src/page.ts` (and siblings) so UI rows build against them before the services exist: `PageTreeNode`, `PageMeta` (with `viewer: { canRead, canEdit, canManage, canVerify }`, `verification`, `counts`), `PageListItem`, `DocSession`, `PushResult`, `PullResult`, `TemplateItem`, `BacklinkItem`, `DecisionCard`, `CommentThreadView`, `VersionItem`, `VersionDiff`, `DatabaseSchema`, `PropertyDef`, `PropertyValue` (discriminated by type), `DatabaseRow`, `DatabaseViewDef`, `MeetingItems`, `ActionItem`.

## Shared modules (row 1, complete, not stubs)

- **Editor schema** `lib/pages/schema/*` (server-safe, no React): `schemaExtensions` built from Tiptap 3 MIT packages: `@tiptap/starter-kit` (paragraph, headings 1 to 3, lists, blockquote, code block, horizontal rule, bold, italic, strike, code, link with `http`, `https` and `mailto` only; its undo/redo disabled because Collaboration provides it), `@tiptap/extension-list` (task list and item; the item gains a `decisionId` attribute), `@tiptap/extension-table` (table kit), `@tiptap/extension-image` (extended: `attachmentId`, `alt`, `decorative`, `caption`), `@tiptap/extension-highlight`, `@tiptap/extension-details` (toggle), `@tiptap/extension-mention` (members: `id`, `label`), and in-repo nodes `callout` (emoji attribute), `fileBlock` (`attachmentId`), `decisionEmbed` (`decisionId`), `decisionDraft` (the "Decision to record" block), and inline atoms `pageLink` (`pageId`), `decisionChip` (`decisionId`), `discussionChip` (`discussionId`), `dateChip` (`date`, ISO day). A global `blockId` attribute on every block node comes from the in-repo `BlockId` extension, whose `appendTransaction` assigns missing ids and replaces duplicates (paste), skipping remote (`y-sync`) transactions. `getPageSchema()` returns the ProseMirror schema; `PAGE_FRAGMENT = "default"` (the field the Collaboration extension uses).
- **Licence check** `lib/pages/licenses.test.ts`: every installed `@tiptap/*` package's `package.json` must say MIT, and `.npmrc` must not point `@tiptap-pro` at a registry. If `@tiptap/extension-details` were not MIT in the installed version, row 1 replaces it with an in-repo `toggle` node (same name in the schema), and the drag handle in row 3 uses the in-repo `BlockHandle` instead of `@tiptap/extension-drag-handle-react`.
- **Document store** `server/pages/doc-store.ts`:
  - `loadDoc(db, pageId)`: `docState` plus updates with `seq > docSeq` in order → `{ doc: Y.Doc, seq }`.
  - `appendUpdate(input: { pageId, userId, update, nonce })`: checks size (1 MB), loads the doc, applies the update to a copy, validates (`yXmlFragmentToProsemirrorJSON` from `@tiptap/y-tiptap`, then `getPageSchema().nodeFromJSON(json).check()`, text ≤ 200,000, encoded state ≤ 2 MB); then in one transaction `UPDATE "Page" SET "lastSeq" = "lastSeq" + 1, "lastEditedAt" = now(), ... , "pendingEditorIds" = (distinct append), "editorsSinceVerified" = (distinct append when verified and not the verifier) WHERE id = $1 RETURNING "lastSeq"` (the row lock orders seqs) and inserts the `PageUpdate`; a repeated `nonce` returns the stored seq. After commit it relays (`relayUpdate`) and schedules a derive. Returns `{ seq }`.
  - `pullUpdates(pageId, after)`: updates after `after`, or `{ reset: state, seq }` when `after < docSeq`.
  - `editPageDoc(pageId, actor, edit: (fragment: Y.XmlFragment) => void)`: the server-edit path; computes the diff with `Y.encodeStateAsUpdate(doc, before)` and appends it like a browser update (nonce `srv:<uuid>`). Helpers in `server/pages/doc-edit.ts`: `insertBlockAfter(fragment, blockId, nodeJson)`, `setBlockAttrs(fragment, blockId, attrs)`, `replaceContent(fragment, json)`, `mapInlineNodes(fragment, type, fn)`. `jsonToYXml` mirrors y-prosemirror's encoding (elements for nodes, text with mark attributes) and is round-trip tested against `prosemirrorJSONToYXmlFragment`.
  - `createDocFromJson(json)`: the initial state for a page made from a template.
- **Derive** `server/pages/derive.ts`: `derivePage(pageId, { force })` takes `pg_try_advisory_xact_lock(hashtext(pageId))` (skips if another derive runs), loads the doc, and writes `contentJson`, `plainText`, `wordCount`, `derivedSeq`, `derivedAt`; replaces `PageReference` rows (diffed); upserts and deletes `PageTask` rows by `blockId`; compacts when updates since `docSeq` reach 100 or 256 KB (`docState` = merged state, delete folded updates); keeps an AUTO version when `lastVersionAt` is older than 10 minutes and there are changes; plans notification events for new mentions (`page_mentions`) and newly assigned tasks (`page_tasks_assigned`); emits `page.content`. Pure helpers in `lib/pages/derive.ts` (`extractText`, `extractReferences`, `extractTasks`, `blockList`) are unit-tested. Called after `push` through `after()` from `next/server` when `derivedAt` is more than 3 seconds old, by the checkpoint beacon, and by the sweep.
- **Relay** `server/pages/relay.ts`: `relayUpdate(pageId, { seq, update, by })` encrypts and publishes `u` on `doc:<pageId>` through the live driver; over 60 KB it publishes `{ seq, big: true }` without the update (clients pull). `relayRequested` comes from the push input (`relay: false` when the sender sees nobody else, NFR-10).
- **Crypto** `lib/pages/crypto.ts` (Web Crypto, used by server and browser): `derivePageKey(secret, pageId)` (server only), `seal(key, bytes)`, `open(key, sealed)`.
- **Access** `server/pages/page.access.ts`: `requirePage(db, userId, pageId, mode)` with mode `read`, `comment`, `edit`, `manage` (access, owner, editors, purge), `verify`; computes the viewer's permissions for `page.get`; throws NOT_FOUND for private pages of others and for pages in workspaces the caller is not in, FORBIDDEN otherwise. `readablePageFilter(userId)` is the SQL fragment every list, search branch and projection read uses (non-private or created by the caller; not a template unless asked; not trashed unless asked). Every H4 service uses it (NFR-7).
- **Membership hook** `server/pages/page-membership.ts`: `pagesAfterMemberLeft(tx, workspaceId, userId)` clears ownership and verification of pages they owned (FR-63), so managers see "Needs an owner"; editor rows go by cascade. Row 1 adds the one-line calls in `workspace.service.ts` (`removeMember`, `leave`) beside H3's `afterMemberLeft`.
- **Limits and labels** `lib/pages/limits.ts` (`MAX_TITLE` 200, `MAX_TEXT` 200,000, `MAX_STATE` 2 MB, `MAX_UPDATE` 1 MB, `MAX_DEPTH` 10, `MAX_PAGES` 5,000 per workspace, `MAX_TEMPLATES` 100, `MAX_EDITORS` 50, `MAX_ROWS` 1,000, `MAX_PROPERTIES` 30, `MAX_VIEWS` 20, `MAX_OPTIONS` 50, `RELAY_MS_SHARED` 400, `RELAY_MS_SOLO` 2,000, `AWARENESS_MS` 1,000, `AWARENESS_HEARTBEAT_MS` 15,000, `POLL_MS` 4,000, `DERIVE_MIN_MS` 3,000, `AUTO_VERSION_MS` 600,000, `SESSION_IDLE_MS` 120,000, `COMPACT_UPDATES` 100, `COMPACT_BYTES` 256 KB, `RELAY_INLINE_MAX` 60 KB, `TRASH_DAYS` 30); `lib/pages/labels.ts` (access labels, presence lines, badges: FRD States and copy); `lib/pages/order.ts` (wraps `fractional-indexing`'s `generateKeyBetween`).
- **Sync transport interface** `lib/pages/sync/transport.ts`: `DocTransport { start(onRemote), sendAwareness(update), stop() }` with `PollingTransport` (complete: pulls every `POLL_MS` while visible) and `createTransport(session)` choosing Ably, local or polling; the Ably/local implementation is row 9's stub.

## Document sync protocol

1. **Open.** The editor calls `pageDoc.session({ pageId })`: `{ seq, state (base64), canEdit, key (base64), channel: "doc:<pageId>", transport: "ably" | "local" | "poll", user: { id, name, color } }`. It applies `state` to a fresh `Y.Doc`, then asks `LiveProvider` to add the page to the token (`useDocChannel(pageId)`, row 1), which re-authorizes the Ably connection with `live.token({ docs })`; `liveToken` checks `requirePage(read)` for each and adds `doc:<pageId>` with `["subscribe", "publish"]`. The local driver's stream route subscribes to the same channel names.
2. **Local edits.** The provider (row 3) collects Yjs updates from the doc (`doc.on("update")`, skipping remote origins), merges them (`Y.mergeUpdates`) and flushes every `RELAY_MS_SHARED` when others are present, `RELAY_MS_SOLO` when alone, and at once on blur or `pagehide`. Each flush is `pageDoc.push({ pageId, update, nonce, relay })`. Failed flushes keep the merged update and retry with backoff (1, 2, 4… up to 30 seconds); the header shows Offline after the first failure.
3. **Remote edits.** Messages `u` on the channel (no `clientId`) are opened with the key; the provider applies `update` with origin `remote` and advances `seq`. A gap (`seq > known + 1`) or `big: true` triggers `pageDoc.pull({ after: known })`. On reconnect, tab focus and every `POLL_MS` in polling mode, the provider pulls.
4. **Awareness.** `y-protocols/awareness` holds `{ user: { id, name, color }, mode: "edit" | "view", cursor }`. Changes are encoded, sealed and published as `a` on the channel by the browser (Ably), or sent to `pageDoc.awareness` (local driver, which publishes them for the browser), at most every `AWARENESS_MS`, plus a heartbeat every 15 seconds; states expire after 30 seconds. Browsers accept an `a` message only when its decoded user id equals the Ably `clientId`. "Who is here" and the relay decision come from awareness.
5. **Close.** `pagehide` sends the final flush and a beacon to `/api/pages/checkpoint`; the provider removes the page from the token's docs.
6. **Access changes.** Changing access, editors or owner emits `page.changed`; open editors refetch `page.get` and switch to read-only or close (FR-57). Pushes are re-checked on the server every time, so a stale editor cannot write. When a page becomes Private, the service calls `revokeUser` for every other member who had it open recently (the awareness list is not trusted; it revokes members of the workspace whose tokens could include the channel: all except the creator), so their tokens are re-issued without the channel.

## Background work

- **Knowledge sweep** `app/api/pages/sweep/route.ts` and `server/pages/sweep.ts` (row 1): `runKnowledgeSweep(now, deadline)` derives pages with `derivedSeq < lastSeq` and `lastEditedAt` older than 30 seconds, keeps session-end versions for pages idle for `SESSION_IDLE_MS` with `lastEditedAt > lastVersionAt`, then runs the slot steps: row 2 `purgeTrash(now)` (trashed over 30 days, 50 at a time; attachments go through the existing `DeletedFile` trigger), row 7 `thinVersions(now)` (FR-43), row 10 `verificationsDue(now)` (pages whose `verifiedUntil` is today or earlier in the owner's time zone and `verificationNotifiedFor IS DISTINCT FROM verifiedUntil` → `page_verification_due` event with dedupe key `verify:<pageId>:<day>`, then sets `verificationNotifiedFor`).
- **Workflow** `.github/workflows/knowledge-sweep.yml` (row 1): `*/10 * * * *` and `workflow_dispatch`, POSTs the route with `DIGEST_RUN_SECRET` until `done`, exits quietly when the secret is not set (like `daily-digest.yml`).
- **Notifications** (planners in `server/services/page-notifications/`, each owned by one row; row 1 adds the event types to `NotificationEvent` and calls stubs returning `[]`): `planPageMentions` (row 3; dedupe `page-mention:<pageId>:<blockId>:<userId>`), `planPageComment` (row 6; PAGE_COMMENT dedupe `page-comment:<threadId>:<recipient>:<n>` where n is the thread's comment count at their last read; PAGE_MENTION for mentions in comments), `planPageTasks` (row 11; `page-task:<taskId>:<assigneeId>`), `planVerificationDue` (row 10). Recipients are filtered through `requirePage(read)`.
- **Home "Needs you"** (sources in `home.service.ts` slot list): row 6 `pageMentionNeeds` (unread PAGE_MENTION and PAGE_COMMENT notifications as items, kind `PAGE_MENTION`), row 10 `verificationNeeds` (pages I own expiring within 7 days or expired, kind `PAGE_REVIEW`), row 11 `pageTaskNeeds` (open tasks assigned to me that are due today or overdue or unseen, kind `PAGE_TASK`). `NeedItem` gains `pageId` (exactly one of `discussionId`, `decisionId`, `pageId` set, plus H3's).
- **Server edits after a decision from a page** (row 5): `decisionService.create` calls `afterDecisionFromPage(decision)` after commit (row 1 adds the call and a stub); it runs `editPageDoc(pageId, actor, insertBlockAfter(blockId, decisionEmbed))`. If the block is gone it appends the embed at the end of the page.

## Live updates

- `packages/validators/src/live.ts` (row 1): `LIVE_KINDS` gains `page.changed`, `page.content`, `page.comments`, `page.versions`, `page.tasks`, `database.changed`, `templates.changed`. The notice gains optional `g` (page id; the database id for `database.changed`). Private pages' notices use H3's `s: "p"` with `u` = the creator, so they never reach `ws:`.
- Document changes and awareness are **not notices**: `docMessageSchema` (`{ t: "u", seq, big?, data? }` and `{ t: "a", data }`, `data` sealed base64) in `packages/validators/src/page-doc.ts`. `LiveDriver` gains `publishDoc(channel, name, data)` (Ably REST `/channels/<name>/messages`; local driver: Redis `live:doc:<pageId>`). `docChannel(pageId) = "doc:" + pageId`.
- `server/live/token.ts` and `drivers.ts` (row 1): `liveToken(userId, docs)` adds `doc:<id>: ["subscribe", "publish"]` for readable pages (H3's map keeps `user:` subscribe and `ws:` subscribe and presence).
- `components/live/LiveProvider.tsx` (row 1): `useDocChannel(pageId, onMessage)` returns `{ publish, ready }`, adding the page to the token docs and re-authorizing (Ably `auth.authorize()`), or subscribing through the local stream; at most 3 doc channels per tab (oldest released).
- `server/live/fromActivity.ts` (row 1): `PAGE_*` and `DATABASE_CREATED` → `page.changed` with `g`; `DECISION_PROPOSED_FROM_PAGE` → `decision.proposed` with `x` only (the service separately emits `page.content` for the page, scoped by its access).
- `lib/live/rules.ts` (row 1; `LiveTarget.match` accepts `g`):
  - `page.changed` → `page.tree` (w), `page.children`, `page.get` (g → `pageId`), `page.list` (w), `pageLink.backlinks`, `pageLink.forDecision`, `pageTemplate.list` (w), `search.query`, `saved.list`, `home.needsYou`.
  - `page.content` → `page.get` (g), `pageLink.backlinks`, `pageLink.decisionsFrom` (g), `pageLink.embeds` (g), `pageLink.forDecision`, `meeting.items` (g), `pageTask.forDecision`, `search.query`. The open editor does not refetch: it receives the change on the doc channel.
  - `page.comments` → `pageComment.list` (g), `pageComment.counts` (g).
  - `page.versions` → `pageHistory.list` (g).
  - `page.tasks` (personal) → `pageTask.mine`, `home.needsYou`.
  - `database.changed` → `database.get` (g → `databaseId`), `database.rows` (g → `databaseId`).
  - `templates.changed` → `pageTemplate.list` (w).
  - The shared `decision` target list gains `pageLink.embeds`, `pageLink.decisionsFrom`, `pageLink.forDecision` (x → `decisionId`), `pageTask.forDecision` (x → `decisionId`) and `database.rows`, so embeds, decision cells and follow-ups follow every decision change.
- Every row's Playwright test checks that a second browser context updates (two members) and, for private pages, that another member's context receives no notice and cannot open the doc channel (FR-72, NFR-2).

## Client

| Area | Files |
| --- | --- |
| Page shell (row 1, then row 2) | Route `app/(workspace)/workspace/[workspaceId]/pages/[pageId]/page.tsx`; `components/pages/PageView.tsx` (header, body and side-panel slots), `PageHeader.tsx`, `Breadcrumbs.tsx`, `hooks/usePage.ts` |
| Pages (row 2) | `components/pages/PagesNav.tsx` (Pages and Private, `PageTree.tsx` with the ARIA tree and drag), `NewPageMenu.tsx`, `PagesBrowser.tsx` (route `.../pages/page.tsx`), `ShareDialog.tsx`, `MoveDialog.tsx`, `TrashList.tsx`, `IconPicker.tsx`, `SavePageButton.tsx` |
| Editor (row 3) | `components/pages/editor/PageEditor.tsx` (Tiptap `useEditor` with Collaboration on the provider's doc), `FormatBar.tsx` (bubble menu from `@tiptap/react/menus`), `BlockHandle.tsx` and `BlockMenu.tsx`, `SlashMenu.tsx` (on `@tiptap/suggestion`), `MentionPicker.tsx`, `LinkPicker.tsx`, `SaveState.tsx`, node views `CalloutView`, `ImageView`, `FileBlockView`, `ChipViews`; `lib/pages/editor/extensions.ts` (client extensions = schema extensions + node views + slots), `slash-items.ts`, `keymap.ts` (Alt+Shift+Up/Down), `lib/pages/sync/provider.ts` (`DocProvider`) |
| Templates (row 4) | `lib/pages/templates/*.ts` (six built-ins as JSON built with schema helpers), `components/pages/templates/TemplateGallery.tsx`, `TemplateChips.tsx`, `SaveTemplateDialog.tsx` |
| Decisions in pages (row 5) | `components/pages/decisions/DecisionEmbedView.tsx`, `DecisionChipView.tsx`, `ProposeDecisionAction.tsx`, `PageDecisions.tsx`, `Backlinks.tsx`, `DecisionPagesPanel.tsx` (decision record) |
| Comments (row 6) | `components/pages/comments/CommentsPanel.tsx`, `CommentThread.tsx`, `CommentAction.tsx`; `lib/pages/editor/comment-highlights.ts` (decorations), `lib/pages/anchors.ts` (relative positions and quote re-anchoring) |
| History (row 7) | `components/pages/history/HistoryPanel.tsx`, `VersionView.tsx`, `VersionDiff.tsx`, `HistoryButton.tsx`; `lib/pages/diff.ts` (block diff by id, words with `lib/word-diff.ts`) |
| Databases (row 8) | `components/database/DatabaseView.tsx`, `TableView.tsx` (ARIA grid), `BoardView.tsx`, `PropertyMenu.tsx`, `CellEditors.tsx`, `FilterBar.tsx`, `SortMenu.tsx`, `ViewTabs.tsx`, `RowProperties.tsx`; `lib/pages/database/values.ts` (display and conversion) |
| Collaboration (row 9) | `lib/pages/sync/live-transport.ts` (Ably and local), `lib/pages/sync/awareness.ts`, `components/pages/collab/Collaborators.tsx`, `lib/pages/editor/carets.ts` (CollaborationCaret configuration, accessible labels) |
| Verification (row 10) | `components/pages/verify/VerifiedBadge.tsx`, `VerifyMenu.tsx`, `VerifyNeedActions.tsx` |
| Meeting notes (row 11) | `lib/pages/meeting.ts` (detection), `components/pages/meeting/MeetingPanel.tsx`, `DecisionLineLabels.ts` (decorations), `TaskChips.tsx`, `DecisionFollowUps.tsx`, `TaskNeedActions.tsx`, route `app/(workspace)/action-items/page.tsx` |

**Cross-row stubs.** Every component, hook or service one row needs from another is created by row 1 as a typed stub with its final props or signature (components render nothing; services throw `SERVICE_UNAVAILABLE`, planners and needs sources return `[]`). The owning row replaces the stub body. Stubs: `PageHeader`, `PagesNav`, `NewPageMenu` (row 2); `PageEditor`, `DocProvider`, `planPageMentions` (row 3); `TemplateChips`, `TemplateGallery` (row 4); `DecisionEmbedView`, `ProposeDecisionAction`, `PageDecisions`, `Backlinks`, `DecisionPagesPanel`, `afterDecisionFromPage` (row 5); `CommentsPanel`, `CommentAction`, `commentHighlights`, `planPageComment`, `pageMentionNeeds` (row 6); `HistoryButton`, `thinVersions` (no-op) (row 7); `DatabaseView`, `RowProperties` (row 8); `createLiveTransport` (returns `PollingTransport`), `Collaborators`, `carets` (row 9); `VerifiedBadge`, `VerifyMenu`, `VerifyNeedActions`, `verificationNeeds`, `verificationsDue` (no-op), `planVerificationDue` (row 10); `MeetingPanel`, `DecisionFollowUps`, `TaskNeedActions`, `pageTaskNeeds`, `planPageTasks`, `decisionLineLabels` (row 11); `purgeTrash` (no-op) (row 2).

**Slot lists.** Each shared file gets a marked list, one placeholder line per row; a row replaces only its own line, so parallel rows conflict only on adjacent single lines, resolved on rebase (the H2 and H3 pattern):

```tsx
{/* H4 slots (<place>): knowledge rows replace their own placeholder with one line. */}
{/* H4 row 10: <VerifiedBadge page={page} /> */}
{/* /H4 slots */}
```

| Shared file | Slots |
| --- | --- |
| `components/workspace/WorkspaceNavigation.tsx` | workspace section: row 2 `PagesNav`; global items: row 11 "My action items" |
| `components/pages/PageView.tsx` (row 2 owns after row 1) | header badges: row 10 `VerifiedBadge`; header actions: row 7 `HistoryButton`, row 9 `Collaborators`, row 10 `VerifyMenu`, row 11 "From these notes"; body: row 3 `PageEditor`, row 4 `TemplateChips`, row 8 `DatabaseView` (database pages) and `RowProperties` (rows); after body: row 5 `PageDecisions` and `Backlinks`; side panel: row 6 `CommentsPanel`, row 7 `HistoryPanel`, row 11 `MeetingPanel` |
| `components/pages/NewPageMenu.tsx` (row 2 owns) | row 4 "From template", row 8 "Database" |
| Page menu in `PageHeader.tsx` (row 2 owns) | row 4 "Save as template", row 12 "Export as Markdown" |
| `lib/pages/editor/extensions.ts` (row 3 owns after row 1) | row 5 `DecisionEmbedView` and `DecisionChipView`, row 6 `commentHighlights`, row 9 `carets`, row 11 `decisionLineLabels` and `TaskChips` |
| `lib/pages/editor/slash-items.ts` (row 3 owns) | row 5 "Decision", row 11 "Decision to record" and "Date" |
| `components/pages/editor/FormatBar.tsx` and `BlockMenu.tsx` (row 3 owns) | row 5 `ProposeDecisionAction`, row 6 `CommentAction` |
| `lib/pages/sync/transport.ts` (row 1) | row 9 `createLiveTransport` |
| Decision record page | record body: row 5 `DecisionPagesPanel` ("From page" and "Mentioned in"), row 11 `DecisionFollowUps` |
| `components/decision/CreateDecisionForm.tsx` | prefill: row 5 `?fromPage=&block=&quote=` |
| `server/services/decision.service.ts` | after commit: row 5 `afterDecisionFromPage` |
| `components/home/HomePage.tsx` | needs actions: row 10 `VerifyNeedActions`, row 11 `TaskNeedActions` |
| `server/services/home.service.ts` | `needsYou` sources: row 6 `pageMentionNeeds`, row 10 `verificationNeeds`, row 11 `pageTaskNeeds` |
| `server/services/notification.service.ts` | page planners: rows 3, 6, 10, 11 |
| `components/command/commandItems.ts` | row 2 pages and "New page", row 4 "New page from template" |
| `server/pages/sweep.ts` | row 2 `purgeTrash`, row 7 `thinVersions`, row 10 `verificationsDue` |
| `components/saved/*` (Saved list item renderer) | row 2 page items |

Design follows `docs/DESIGN_SYSTEM.md` (dashboard layout, full width, Canopy tokens), light and dark, phone to desktop. The page body reads at a comfortable measure (about 760 px) centred in the full-width content area, with the side panel docked on the right at 1280 px and wider and as a bottom sheet below; database pages use the full width.

## Security and privacy

- **Access:** every query and mutation goes through `requirePage` or `readablePageFilter`; private pages answer NOT_FOUND to others; managers have no read bypass for private pages (PRD decision).
- **Notices:** private-page notices use `s: "p"` to the creator only; the publish test asserts no `ws:` channel receives them. Projection reads (backlinks, decision "Pages", follow-ups) filter source pages through `readablePageFilter`.
- **Doc channels:** granted per page in the token only after `requirePage(read)`; payloads sealed with the per-page key (NFR-11); browsers accept `u` only without `clientId` and `a` only when the user id matches the `clientId`; the server never trusts awareness.
- **Validation:** every update is decoded and the resulting document checked against the schema and limits before it is stored; links allow `http`, `https` and `mailto` only; images and files reference attachments of the same workspace (checked at derive; foreign ids are dropped from the projection and rendered as "File unavailable").
- **Rendering:** page content renders only through the Tiptap schema (no raw HTML); pasted HTML is parsed by the schema; comment bodies use the existing sanitized `Markdown` component.
- **Server edits** use the same store, so they are logged as updates with the acting user (or null for system) and appear in history.
- **Search:** the PAGE branch joins `Page` with `readablePageFilter` and the searcher's memberships; trashed and template pages excluded; snippets from `ts_headline` over `plainText`.
- **Activity:** events only for non-private pages; summaries carry titles, never content.
- **Promote from a private page:** the decision stores the quote (visible to the workspace by design, with the warning) and `sourcePageId`; the record shows the link only when `requirePage(read)` passes for the viewer, otherwise "From a private page".
- **Rate limits:** NFR-9 budgets with `createRateLimitGuard`.
- **Export and erasure:** row 12 (FR-74).

## Performance

- `pageDoc.session`: one read of `docState` plus at most 100 updates (compaction bound), merged in memory; target under 250 ms p95 for a 50 KB page.
- `pageDoc.push`: one load and validation in memory, one short transaction; derive runs after the response (`after()`), at most every 3 seconds per page; target under 150 ms p95.
- `page.tree`: one indexed query over `(workspaceId, parentId, position)` for the first two levels and expanded ids; target under 200 ms with 500 pages.
- `database.rows`: rows of one database (at most 1,000) loaded with `id, title, position, properties, createdAt, lastEditedAt`, filtered and sorted in memory with typed comparators (`server/services/database.query.ts`), decision statuses batch-loaded; target under 300 ms p95. `setCell` is a single `jsonb_set` update, so different cells never overwrite each other (FR-47).
- Seeded timing tests (rows 1, 2, 8): 500 pages, a 50 KB page with 100 pending updates, a database of 1,000 rows; 20 calls per endpoint; assert p95 in CI.

## Alternatives considered

- **Cloudflare Durable Objects transport.** Rejected for now (new account, second auth and store). If the Ably budget comes close, the January option is: the author creates a free Cloudflare account and runs `npx wrangler login`; the repository gains `apps/collab-worker` (a y-partyserver Durable Object per page that verifies a short-lived HMAC ticket from `pageDoc.session` and posts merged updates back to `/api/pages/doc-sync` with a shared secret); the author sets `COLLAB_SHARED_SECRET` in both Cloudflare (`wrangler secret put`) and Vercel, and `NEXT_PUBLIC_COLLAB_WS_URL` in Vercel; `createTransport` uses it when the URL is set, and the Ably relay stays the fallback. Postgres stays the store.
- **Content-free notices plus a pull for every change:** simpler and content never touches Ably, but doubles requests per viewer and adds latency; it is the large-change path and the fallback.
- **Storing ProseMirror JSON and last-write-wins saves:** no real co-editing; rejected.
- **Comment marks in the document:** rejected above.
- **One table per database or an EAV table for cells:** typed SQL filtering, but schema changes become migrations or wide joins; `jsonb` cells with in-memory filtering under a 1,000-row cap are simpler and fast enough; revisit with relations in January.
- **`y-indexeddb` for offline:** rejected (no page content on devices, PRD).
- **Tiptap's `UniqueID` extension for block ids:** works, but has known interactions with collaborative transactions; the in-repo `BlockId` is about 50 lines and fully tested.
- **Parsing `when` phrases for due dates ("by Friday"):** H3's `lib/slash/when.ts` could do it, but explicit date chips are unambiguous and keep H4 independent of H3 row 8; January list.

## Test plan

| Requirement | Suite | Test |
| --- | --- | --- |
| Schema, derive, crypto, order, limits, licences | unit (`lib/pages/schema.test.ts`, `derive.test.ts`, `crypto.test.ts`, `order.test.ts`, `licenses.test.ts`) | Round trip JSON ↔ Yjs (`jsonToYXml` vs `prosemirrorJSONToYXmlFragment`); BlockId assigns and de-duplicates; references and tasks extracted (first mention, first date chip, `decisionId`); seal and open, wrong key fails; keys between neighbours; every `@tiptap/*` package is MIT |
| Live scope and doc channels | node (`server/live/live.test.mjs`, extended in row 1; `rules.paths.test.mjs`) | `s: "p"` page notices only on the creator's channel; token includes `doc:` only for readable pages; new kinds validate; every path named in the new rules exists |
| FR-20, FR-21, FR-52, FR-56, FR-70 to FR-73, NFR-1, NFR-2, NFR-6, NFR-7, NFR-12 | real database (`server/api/knowledge.integration.test.mjs`, row 1) | Push validates, orders and stores; nonce retry returns the same seq; oversize and invalid updates refused; read-only push refused; pull after compaction returns a reset; derive writes text, references and tasks; server edits append and relay; the decision source CHECK accepts a page source; leaving the workspace clears ownership; private pages hidden from every read path; **convergence**: three simulated editors with random concurrent edits through `appendUpdate` and the local driver, delays and reordering, end identical to the server |
| FR-1 to FR-12 | real database (`page.integration.test.mjs`) | Create with access inheritance; tree order and lazy children; move rules (cycle, depth, private), concurrent moves; access and editors per level and role; owner hand-over; trash subtree, restore to old parent or top level, purge by sweep after 30 days; browser filters; saved; search returns only readable, not trashed, not templates; verified boost; seeded tree timing |
| FR-13 to FR-22 | Vitest (`components/pages/editor/*.test.tsx`, `lib/pages/editor/*.test.ts`) and real database (`page-mentions` cases in `page.integration.test.mjs`) | Shortcuts, slash listbox keyboard, block moves and announcements, paste sanitizing, alt text prompt, save states; a new mention notifies once and never for unreadable or private pages |
| FR-23 to FR-26 | real database (`page-template.integration.test.mjs`) | Built-ins present; `{{date}}` and `{{me}}` filled in the member's zone; new block ids; workspace template limits and permissions; editing a template leaves pages unchanged |
| FR-27 to FR-33, FR-51 | real database (`page-link.integration.test.mjs`) | Backlinks follow edits and trash and respect readability; propose from a page writes the source, the event and the embed (also on Locked pages and when the block was deleted); decisions-from lists sourced and embedded once; decision "Pages" hides private sources |
| FR-34 to FR-38 | real database (`page-comment.integration.test.mjs`) and Vitest (`lib/pages/anchors.test.ts`) | Thread lifecycle, permissions (readers of Locked pages comment), notifications and dedupe; anchors follow concurrent edits, detach on deletion, re-anchor by quote after restore |
| FR-39 to FR-43 | real database (`page-history.integration.test.mjs`) and Vitest (`lib/pages/diff.test.ts`) | Auto versions at 10 minutes and session end; named versions; diff by block id; restore keeps "Before restore" and reaches open copies; thinning keeps the right versions |
| FR-44 to FR-51, NFR-3 | real database (`database.integration.test.mjs`) | Property limits and conversions with counts; value validation per type; concurrent `setCell` on different cells keeps both; filters and sorts per operator; board grouping and moves; views; 1,000-row timing |
| FR-52 to FR-58 | Playwright (`e2e/knowledge/collab.spec.ts`, local driver) and real database (`collab.integration.test.mjs`) | Two contexts type in the same block and converge; remote text under 1 s; cursors and "who is here"; offline then reconnect syncs both ways; access changed to read-only and revoked while open; polling fallback with the live driver off; awareness relay limits |
| FR-59 to FR-63 | real database (`page-verify.integration.test.mjs`) | Permissions, badge data, edited-since counts, Needs you window, one due notification per expiry across sweeps (owner's zone), owner leaving clears verification |
| FR-64 to FR-69 | real database (`meeting.integration.test.mjs`) and Vitest (`lib/pages/meeting.test.ts`) | Detection rules (prefixes, blocks, already proposed); propose all is idempotent and requests reviews from member attendees; follow-up links; assignment notification once; Needs you rules; Done from Needs you ticks the page for an open second context |
| FR-74 | `account.integration.test.mjs` (row 12) | Export contents (Markdown and CSV); erasure keeps pages as "Former member", purges private pages, rewrites mentions, removes from authors, editors and tasks |
| F1 to F14, FR-72, NFR-5 | Playwright (`e2e/knowledge/<area>.spec.ts`, one per row) | Each flow end to end with two members; second context updates live; private page invisible to a third member; phone width |
| NFR-4 | `e2e/a11y.spec.ts` (row 12) | Page with every block type, tree, browser, share dialog, comments panel, history and diff, database table and board, meeting panel, action items, light and dark: 0 violations; a keyboard-only flow writes, moves a block, comments and proposes |
| FR-75 | Vitest (features and roadmap tests) | Features describe H4, Roadmap shows H4 shipped, Changelog entry at release |

Row 1 adds the script `test:knowledge-api` (`node --test --test-concurrency=1 "server/api/{knowledge,page,page-template,page-link,page-comment,page-history,database,collab,page-verify,meeting}.integration.test.mjs"`) and its step in `.github/workflows/ci.yml`, and creates each suite file with a `test.todo` so the script runs before the owning row fills it. Suites that need content before row 3 merges build documents with `createDocFromJson` and `appendUpdate` directly.

## Rollout

1. **Merge into `dev`:** row 1 first (after H3 row 1; migration, validators, schema, document store, stubs, rules, slots; nothing visible yet). Rows 2 to 11 in any order as their checks pass; rows 2 and 3 are the ones to merge first when possible, because every other row shows its UI inside the page view and editor. Row 12 last.
2. **Setup by the author: none required.** No new account, service or environment variable:
   - The page channel key is derived from `JWT_SECRET` (already set). Ably (`ABLY_API_KEY`, `LIVE_DRIVER=ably`) is already configured; the token change takes effect as tokens refresh or on reload.
   - The knowledge sweep workflow reuses the `DIGEST_RUN_SECRET` repository secret and the production URL already used by `daily-digest.yml`.
   - R2 stores page images and files under the existing quota.
3. **Release (author's go):** `migrate-production.yml` runs `20270101_knowledge` (after `20261231_real_time`) with approval, then the deploy. Changelog entry: "Knowledge: pages, templates, decision embeds, comments, history, databases, editing together, verified pages and meeting notes to decisions".
4. **Backing out:** the migration is additive; UI rows can be reverted independently; the sweep workflow can be disabled; setting `RELAY_MS_SHARED` higher or forcing `transport: "poll"` in `createTransport` cuts Ably use without breaking editing.

## Delivery plan

Row 1 merges first; rows 2 to 11 are built in parallel, each in its own worktree and branch, and merged one at a time when all checks pass (rebasing on the slot-list lines); row 12 last. One issue per row. Every row's pull request states its live rule and includes a two-context Playwright check (live updates by default).

| # | Pull request | Owns | Covers | Tests | Live rule |
| --- | --- | --- | --- | --- | --- |
| 1 | `Commons: Knowledge: data, validators, editor schema, document store, stub routers, live rules and slots (H4 FR-20, FR-21, FR-56, FR-70 to FR-73)` | `prisma/schema.prisma`, migration `20270101_knowledge` (with hand-written SQL); `packages/validators/src/page.ts`, `page-doc.ts`, `page-template.ts`, `page-comment.ts`, `page-history.ts`, `database.ts`, `meeting.ts` (inputs and output types), edits to `live.ts` (kinds, `g`, `docMessageSchema`), `search.ts` (`PAGE`), `decision.ts` (page source), `index.ts`; `apps/commons/package.json` (Tiptap 3 MIT packages, `yjs`, `y-protocols`, `fractional-indexing`, `test:knowledge-api`) and the lockfile; `.github/workflows/ci.yml` step; `.github/workflows/knowledge-sweep.yml`; `lib/pages/schema/*`, `lib/pages/derive.ts`, `crypto.ts`, `limits.ts`, `labels.ts`, `order.ts`, `licenses.test.ts`, `lib/pages/sync/transport.ts`; `server/pages/doc-store.ts`, `doc-edit.ts`, `derive.ts`, `relay.ts`, `page.access.ts`, `page-membership.ts` (and its calls in `workspace.service.ts`), `sweep.ts`; routes `app/api/pages/checkpoint`, `app/api/pages/sweep`; `page-doc.router.ts` (complete except `awareness`); `decision.service.ts` (page source validation, `sourceDiscussionTitle` = page title, the `afterDecisionFromPage` call); `notification.service.ts` (page event types and planner slots), `notification.preferences.ts` (`ABOUT_YOU` additions), notification links in `NotificationDropdown.tsx`, `NeedKind` and `NeedItem.pageId` in `home.service.ts` with its slot list; `RecentActivity.tsx` sentences; `server/live/fromActivity.ts`, `drivers.ts` (`publishDoc`), `token.ts` (`docs`), `app/api/live/stream/route.ts` (doc channels), `lib/live/rules.ts`, `LiveProvider.tsx` (`useDocChannel`); every new router as a stub with final inputs and `root.ts` registrations; every cross-row stub (Client); the page route and `PageView.tsx` shell; every slot list in the Slots table | FR-20, FR-21 (store limits), FR-56, FR-70 (mappings), FR-71 (types and preferences), FR-72 (kinds, scope, rules), FR-73, NFR-1, NFR-2, NFR-6, NFR-7, NFR-8, NFR-11, NFR-12, NFR-13 | Vitest `lib/pages/*.test.ts`; node `server/live/live.test.mjs`, `rules.paths.test.mjs`; real DB `knowledge.integration.test.mjs` (with convergence); empty suite files for rows 2 to 11 | Adds every kind, mapping and rule above; asserts private scope never reaches `ws:` and doc channels only for readers |
| 2 | `Commons: Pages: tree, sidebar, browser, access, owners, trash, saved, search and Cmd-K (H4 FR-1 to FR-12)` | `server/services/page.service.ts`, `page.router.ts`; `components/pages/PagesNav.tsx`, `PageTree.tsx`, `PageHeader.tsx`, `Breadcrumbs.tsx`, `NewPageMenu.tsx`, `PagesBrowser.tsx`, `ShareDialog.tsx`, `MoveDialog.tsx`, `TrashList.tsx`, `IconPicker.tsx`, `SavePageButton.tsx`; `hooks/usePage.ts`; route `workspace/[workspaceId]/pages/page.tsx`; the PAGE branch in `search.service.ts` and its rendering in `SearchPage.tsx`; pages in `commandItems.ts`; `pageId` in `saved.service.ts` and the Saved item renderer; `purgeTrash` sweep step; slot lines: `PagesNav`, command items, Saved items | FR-1 to FR-12, FR-70 (page events) | `page.integration.test.mjs`; Vitest `components/pages/*.test.tsx`; Playwright `e2e/knowledge/pages.spec.ts` | `page.changed` from PAGE_* events (private: `s: "p"`); tree, browser and search refetch |
| 3 | `Commons: Editor: Tiptap block editor, block menu, mentions, links, files, Markdown and saving (H4 FR-13 to FR-22)` | `components/pages/editor/*`; `lib/pages/editor/extensions.ts`, `slash-items.ts`, `keymap.ts`; `lib/pages/sync/provider.ts`; `pageLink.pickTargets`; attachments with a page target in `server/services/files/attachment.service.ts`; `server/services/page-notifications/mentions.ts`; slot line: `PageEditor` | FR-13 to FR-22, FR-17 notifications | Vitest `components/pages/editor/*.test.tsx`, `lib/pages/editor/*.test.ts`; mention cases in `page.integration.test.mjs`; Playwright `e2e/knowledge/editor.spec.ts` | Content through the doc channel (polling until row 9); `page.content` after derive refreshes meta and projections |
| 4 | `Commons: Templates: built-in and workspace templates, new page from template (H4 FR-23 to FR-26)` | `lib/pages/templates/*`; `server/services/page-template.service.ts`, `page-template.router.ts`; `components/pages/templates/*`; slot lines: `TemplateChips`, "From template", "Save as template", command item | FR-23 to FR-26 | `page-template.integration.test.mjs`; Vitest `components/pages/templates/*.test.tsx`; Playwright `e2e/knowledge/templates.spec.ts` | `templates.changed` (w); new pages via `page.changed` |
| 5 | `Commons: Decisions in pages: decision embeds, propose from a page, decisions from this page and backlinks (H4 FR-27 to FR-33)` | `server/services/page-link.service.ts` (all but `pickTargets`), `page-link.router.ts`; `afterDecisionFromPage`; `components/pages/decisions/*`; `?fromPage=` in `CreateDecisionForm.tsx`; decision record `DecisionPagesPanel`; slot lines: embed and chip views, "Decision" slash item, `ProposeDecisionAction`, `PageDecisions`, `Backlinks` | FR-27 to FR-33 | `page-link.integration.test.mjs`; Vitest `components/pages/decisions/*.test.tsx`; Playwright `e2e/knowledge/decisions.spec.ts` (finalize in one context, embed updates in the other) | Decision kinds refetch `pageLink.embeds`, `decisionsFrom`, `forDecision`; the inserted embed arrives on the doc channel |
| 6 | `Commons: Block comments: threads on selections and blocks, replies, resolve and notifications (H4 FR-34 to FR-38)` | `server/services/page-comment.service.ts`, `page-comment.router.ts`; `server/services/page-notifications/comments.ts`, `server/services/home.page-mentions.ts`; `components/pages/comments/*`; `lib/pages/editor/comment-highlights.ts`, `lib/pages/anchors.ts`; slot lines: `CommentsPanel`, `CommentAction`, `commentHighlights`, `pageMentionNeeds`, planner | FR-34 to FR-38 | `page-comment.integration.test.mjs`; Vitest `lib/pages/anchors.test.ts`, `components/pages/comments/*.test.tsx`; Playwright `e2e/knowledge/comments.spec.ts` | `page.comments` (g; private `s: "p"`) |
| 7 | `Commons: History: automatic and named versions, compare and restore (H4 FR-39 to FR-43)` | `server/services/page-history.service.ts`, `page-history.router.ts`; `thinVersions`; `components/pages/history/*`; `lib/pages/diff.ts`; slot lines: `HistoryButton`, `HistoryPanel`, sweep step | FR-39 to FR-43 | `page-history.integration.test.mjs`; Vitest `lib/pages/diff.test.ts`, `components/pages/history/*.test.tsx`; Playwright `e2e/knowledge/history.spec.ts` | `page.versions` (g); restore reaches editors on the doc channel |
| 8 | `Commons: Databases: properties, rows, table and board views, filters and sorts (H4 FR-44 to FR-51)` | `server/services/database.service.ts`, `database.query.ts`, `database.router.ts`; `components/database/*`; `lib/pages/database/values.ts`; slot lines: `DatabaseView`, `RowProperties`, "Database" in the new page menu | FR-44 to FR-51, FR-70 (database event) | `database.integration.test.mjs` (with the 1,000-row timing); Vitest `components/database/*.test.tsx`; Playwright `e2e/knowledge/databases.spec.ts` | `database.changed` (g = database id); row pages use the doc channel |
| 9 | `Commons: Collaborative editing: live relay, cursors, who is here and fallback (H4 FR-52 to FR-58)` | `lib/pages/sync/live-transport.ts`, `awareness.ts`; `pageDoc.awareness`; `components/pages/collab/*`; `lib/pages/editor/carets.ts`; access-change handling in the editor (read-only switch, close, revoke on Private); slot lines: `createLiveTransport`, `Collaborators`, `carets` | FR-52 to FR-58, NFR-6 (browser), NFR-10 | `collab.integration.test.mjs`; Vitest `lib/pages/sync/*.test.ts`; Playwright `e2e/knowledge/collab.spec.ts` (local driver; polling with live off) | `doc:<pageId>` messages `u` (server) and `a` (browsers); `page.changed` for access |
| 10 | `Commons: Verified pages: verify, review dates, needs review and owners (H4 FR-59 to FR-63)` | `server/services/page-verify.service.ts`, `page-verify.router.ts`; `verificationsDue`, `verificationNeeds`, `server/services/page-notifications/verification.ts`; `components/pages/verify/*`; the Verified and Needs review filters' badge rendering in `PagesBrowser.tsx` and `SearchPage.tsx` (one line each); slot lines | FR-59 to FR-63 | `page-verify.integration.test.mjs`; Vitest `components/pages/verify/*.test.tsx`; Playwright `e2e/knowledge/verify.spec.ts` | `page.changed` from PAGE_VERIFIED; due items via `notification.created` |
| 11 | `Commons: Meeting notes: decision lines, action items and follow-ups for decisions (H4 FR-64 to FR-69)` | `lib/pages/meeting.ts`; `server/services/meeting.service.ts`, `page-task.service.ts`, `meeting.router.ts`, `page-task.router.ts`; `server/services/page-notifications/tasks.ts`, `server/services/home.page-tasks.ts`; `components/pages/meeting/*`; route `app/(workspace)/action-items/page.tsx`; slot lines: "My action items", "From these notes", `MeetingPanel`, `decisionLineLabels`, `TaskChips`, "Decision to record" and "Date" slash items, `DecisionFollowUps`, `TaskNeedActions`, `pageTaskNeeds`, planner | FR-64 to FR-69 (the Meeting notes template content itself ships in row 4) | `meeting.integration.test.mjs`; Vitest `lib/pages/meeting.test.ts`, `components/pages/meeting/*.test.tsx`; Playwright `e2e/knowledge/meeting.spec.ts` | `page.tasks` (personal) and `page.content`; proposals via `decision.proposed`; ticks arrive on the doc channel |
| 12 | `Commons: Knowledge: export, erasure, landing pages and canvas boards (H4 FR-74, FR-75)` | `account.service.ts` export and erasure for H4 data (mention rewriting through `editPageDoc`); `lib/pages/markdown.ts` (Markdown serializer) and CSV writer; route `app/api/pages/[pageId]/export/route.ts`; "Export as Markdown" slot line; `app/(marketing)/features`, `roadmap` (H4 shipped, H5 next), `changelog` at release; `e2e/a11y.spec.ts` additions; `docs/how-to-do-devops.md` (knowledge sweep, Ably budget levers); canvas Built boards (page with editor, tree, comments, history, database table and board, meeting panel; desktop, tablet, phone × light and dark) | FR-74, FR-75, NFR-4 | `account.integration.test.mjs`; Vitest `lib/pages/markdown.test.ts`, features and roadmap tests; a11y spec | Export and erasure emit the existing `profile.changed` and `membership.removed` notices; rewritten pages emit `page.content` |

## January list

Refinements deliberately left out so H4 fits the deadline:

- Inline database views inside pages (linked views), relations and rollups between databases, formulas, calendar, timeline and gallery views, column widths, CSV import.
- Database templates (Launch checklist, Vendor comparison with a Decision property, Hiring pipeline) and a person-property assignment notification.
- Page covers, a table of contents rail ("On this page"), page width toggle, emoji reactions on page comments.
- "Remind me" on pages (H3 reminders gain a page target), "Start a page from a discussion" and "Move a message to a page".
- Backlinks from Markdown links in discussions, replies, decisions and messages to pages.
- Due dates written in words in action items ("by Friday") using H3's time grammar; recurring meeting-notes pages.
- Promote a page comment thread to a decision.
- Workspace-wide export of all pages as a Markdown zip for managers; print stylesheet polish for PDF.
- Notion, Google Docs and Confluence import (Markdown and HTML), then H7 imports.
- Version authorship per block ("who wrote this") and a word-level history timeline.
- Optional Cloudflare Durable Objects transport for collaborative editing (setup in Alternatives) if the Ably budget comes close.
- Syntax highlighting in code blocks (lowlight), math, and Mermaid diagrams.
- Page analytics (views) and "stale page" suggestions for verification.
- AI summaries of pages and "draft a proposal from this page" (H6).
