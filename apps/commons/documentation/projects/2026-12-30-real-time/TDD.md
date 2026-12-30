# TDD: Real time (Horizon 3)

Status: approved for build 2026-12-30 (decisions taken under the author's delegation). Issues are created per Delivery plan row.

## Context

- [PRD](./PRD.md) and [FRD](./FRD.md), approved for build 2026-12-30. Deadline: H2 to H7 by 3 January 2027, so H3 is built on 31 December by about eight agents in parallel. The design is shaped for that: **row 1 lands every schema change, validator, stub router, cross-row stub, live mapping and rule, and the marked slot lists in shared files**; rows 2 to 9 each own separate files and can be built at the same time; row 10 closes with export, erasure and the landing pages.
- **Code involved:**
  - `prisma/schema.prisma`: `Workspace`, `WorkspaceMember` (`@@unique([workspaceId, userId])`), `Discussion`, `Comment`, `Decision` (after H2: `sourceCommentId`, `sourceQuote`; `sourceDiscussionId` is nullable with `sourceDiscussionTitle` required and the `Decision_source_scope_check` CHECK), `Notification` (`dedupeKey` unique, `discussionId`, `commentId`, `metadata`), `NotificationType`, `ActivityEvent` with `ActivityKind` and `ActivitySubjectType`, `Reaction` (CHECK exactly one of discussion or comment; eight emoji), `Attachment` (`Attachment_target_check`), `UserPreference` (`mutedKinds`, `timeZone`), `WorkspaceNotificationLevel` (ALL, INVOLVED, NONE).
  - Live updates: `packages/validators/src/live.ts` (`LIVE_KINDS`, `liveNoticeSchema` with `k w u d c x by at`, `channelsFor` publishing on `ws:<w>` and `user:<u>`), `server/live/publish.ts` (`emitLive`, `withLiveChanges`, one Ably batch request per change), `server/live/drivers.ts` (Ably REST publish with `clientType=server`, `signAblyTokenRequest` signing **subscribe-only** capabilities for the given channels, `revokeUser`; the local driver over Redis pub/sub and `app/api/live/stream/route.ts`), `server/live/token.ts` (`liveChannelsFor`: the user channel and one `ws:` channel per membership), `server/live/fromActivity.ts` (every `ActivityKind` → a `LiveKind`), `lib/live/rules.ts` (`LIVE_RULES`: kind → tRPC paths and input matches), `components/live/LiveProvider.tsx` (one connection per tab, batching, the polite announcer, reconnect on membership changes), `lib/live/useLiveThread.ts` (scroll anchoring).
  - Notifications: `server/services/notification.service.ts` (`NotificationEvent` union planned in the queue consumer), `server/services/notification.preferences.ts` (`ABOUT_YOU`, workspace levels, muted kinds), `server/queue/notification.queue.ts` (Vercel Queues on Vercel, BullMQ elsewhere) and `notification.processor.ts`, `components/notification/NotificationDropdown.tsx`.
  - Services and routers: `server/services/workspace.service.ts` (`create`, `addMember`, `removeMember`, `leave`, each calling `withdrawReviewsForMember` inside the transaction), `invite.service.ts`, `account.service.ts` (`exportData`, `eraseClosedAccounts`, `FORMER_MEMBER`), `activity.service.ts` (`recordActivity` in the same transaction), `home.service.ts` (`NeedKind`, `needsYou`), `search.service.ts` (one `UNION ALL` over generated `searchVector` columns, scoped by `WorkspaceMember`), `decision.service.ts`, `workspace.permissions.ts`, `server/middleware/rateLimit.ts` (`createRateLimitGuard`, Upstash), routers in `server/api/routers/*.router.ts` with the local `limited()` helper and `execute()`, joined in `server/api/root.ts`.
  - Client: `components/workspace/WorkspaceNavigation.tsx` (sidebar; already has the H2 slot list), `components/shell/WorkspaceAppShell.tsx` (mounts `LiveProvider`), `components/shell/AccountMenu.tsx`, `components/common/Markdown.tsx` (react-markdown, sanitized, `remarkMentions`), `components/common/MentionTextarea.tsx` and `MarkdownField.tsx`, `components/comment/CommentList.tsx` and `CreateCommentForm.tsx`, `components/command/CommandPalette.tsx` with `commandItems.ts`, `components/search/SearchPage.tsx`, `components/home/HomePage.tsx`, `components/discussion/EditHistory.tsx`, `components/decision/CreateDecisionForm.tsx` (reads `?fromComment=&quote=` after H2).
  - Scheduler: `.github/workflows/daily-digest.yml` (hourly) and `notification-health.yml` (every 15 minutes) call secret-protected routes; `server/utils/scheduler-auth.ts` checks `DIGEST_RUN_SECRET`. The repository is public, so GitHub Actions minutes are free.
  - Environment: `server/env.ts` (Zod), `ABLY_API_KEY`, `LIVE_DRIVER` (`ably` in production, `local` in development and CI).
- **Facts the design rests on:**
  - Live notices carry ids, never content; tabs refetch through checked queries. A notice with `w` goes to every member of the workspace.
  - Browser tokens are subscribe-only today and list exact channels. Ably's free plan allows 200 concurrent channels, so new per-conversation channels would be the first limit hit.
  - Every activity event becomes a live notice automatically; changes the log does not record call `emitLive` themselves.
  - Notification planning already happens off the request (queue consumer), so message fan-out never slows a send.
  - The CI live driver is `local`, so anything real time must also work without Ably.

## Design overview

H3 adds one conversation model, a message stream on it, and small features around it, all through the existing patterns (service + router + validators + live notice + rule):

- **Conversations** (`Conversation`, `ConversationMember`) cover public and private channels, direct messages (one or two people, keyed by a sorted `dmKey`) and group messages. Unread state is a read point (`lastReadAt`) per participant.
- **Messages** (`Message`, `MessageRevision`, `MessageMention`) with a generated search vector. System lines are messages of kind SYSTEM whose text is rendered from `metadata`, so names stay current.
- **Delivery = notice + incremental fetch.** A send writes the message, then emits `message.created` with the conversation id `t`. The open conversation view calls `message.since` and appends; everything else (sidebar unread counts, Home) refreshes through rules. **Private conversations' notices go only to participants' `user:` channels** (a new scope flag `s: "p"`), so a workspace never learns that a private conversation exists.
- **Presence** uses Ably presence on the existing `ws:` channels (the token gains the `presence` capability there, nothing else). The same state is mirrored in Redis on transitions, which powers the local driver (CI) and lets push skip people who are looking at Commons. **Typing goes through the server**: a throttled mutation publishes an ephemeral `typing` notice; browsers never publish.
- **Polls** (`Poll`, `PollOption`, `PollVote`) hang off a message or a discussion reply.
- **Scheduled work** (`ScheduledMessage`, `Reminder`, `Poll.closesAt`) is stored in Postgres as the source of truth and run by one due runner. **QStash** calls it at each item's time; a **GitHub Actions sweep every 5 minutes** catches anything missed and arms items that come within QStash's 7-day window. Claims use row locks, so every item runs once.
- **Slash commands** are parsed in the browser (`lib/slash/*`) and call the routers that already exist for each action; only `/decide` has its own server procedure.
- **PWA and push**: `app/manifest.ts`, `public/sw.js`, `PushSubscription`, and `web-push` with VAPID keys, called where notifications are written.
- **Commons' edge**: messages and polls feed H2's decision record. `Decision` gains `sourceMessageId`, `sourceConversationId` and `sourcePollId` beside H2's `sourceCommentId`.

### Why notices plus a fetch, not message content over Ably

Sending message bodies through Ably would save one request per message (about 100 to 300 ms), but it would put private text on a third-party channel, force per-conversation channels or user-channel fan-out of full bodies, make Ably the source of truth for ordering, and break the rule every existing feature follows. A notice plus `message.since` keeps one checked read path, reuses the local driver in CI, and meets the 2-second target (NFR-3) comfortably: Ably delivery is typically under 100 ms and the indexed fetch under 50 ms.

### Why QStash plus a 5-minute sweep

| Option | Precision | Cost and limits | Verdict |
| --- | --- | --- | --- |
| Vercel Cron (Hobby) | Once a day | Free | Too coarse |
| Vercel Schedules (Hobby) | 15-minute jitter, at most every 15 minutes, one-time schedules supported | Free, 1,000 schedules per team | Jitter alone breaks "a few minutes" |
| GitHub Actions schedule | Every 5 minutes at best; runs are often 5 to 20 minutes late under load and can be skipped | Free (public repository) | Good backstop, poor primary |
| **Upstash QStash** | Delivers at the requested second (`notBefore`), retries on failure, signs each call | Free: 1,000 messages a day, delays up to 7 days; same Upstash account as Redis | **Primary** |

So each item is **armed** in QStash when it is created or edited, if it is due within 7 days (deduplication id `<kind>:<id>:<dueEpoch>` makes re-arming safe). The sweep (`*/5 * * * *`) runs everything overdue and arms items that entered the 7-day window. If QStash is not configured (development, CI, previews) or refuses (daily limit), items wait for the sweep: within about 15 minutes in practice. The due handler ignores a call whose item is no longer pending or whose due time moved (an edit), so stale QStash messages are harmless.

### Presence and typing on the existing channels

Ably presence on `ws:<workspaceId>` gives instant enter and leave (including closed tabs, after Ably's 15-second grace) with no extra channel. Presence data is only `{ s: "active" | "idle" }`; clients ignore anything else, and the `clientId` is bound by the token, so nobody can appear as someone else. Do not disturb and status live in Postgres (`UserPreference`) and travel as `presence.changed` notices, because they must survive reloads and expire on time.

Typing through Ably presence would need per-conversation channels (the 200-channel limit) or would leak "typing in conversation X" to the whole workspace. Through the server, `presence.typing` checks access, sets `typing:<conversationId>:<userId>` with `SET NX EX 3` in Redis and only then publishes, which is the NFR-10 throttle; private conversations' typing goes to participants' user channels only.

## Data model

One additive migration, `20261231_real_time`:

```prisma
enum ConversationKind { PUBLIC_CHANNEL PRIVATE_CHANNEL DIRECT GROUP }
enum ConversationNotifyLevel { ALL MENTIONS NOTHING }
enum MessageKind { USER ME SYSTEM POLL DECISION }
enum ChannelCreation { MEMBERS MANAGERS }
enum ScheduledStatus { PENDING SENT CANCELLED FAILED }
enum ReminderStatus { PENDING FIRED DONE CANCELLED }

// NotificationType gains DIRECT_MESSAGE, CHANNEL_MESSAGE, CHANNEL_ADDED, REMINDER_DUE,
//   SCHEDULED_SEND_FAILED, POLL_CLOSED.
// ActivityKind gains CHANNEL_CREATED, CHANNEL_UPDATED, CHANNEL_ARCHIVED, CHANNEL_UNARCHIVED,
//   POLL_CREATED, POLL_CLOSED, POLL_CONVERTED, DECISION_PROMOTED_FROM_MESSAGE.
// ActivitySubjectType gains CHANNEL, POLL.

model Workspace {
  // ...existing fields
  channelCreation ChannelCreation @default(MEMBERS)
  conversations   Conversation[]
}

model UserPreference {
  // ...existing fields
  statusEmoji     String?    // one emoji
  statusText      String?    // 1 to 100
  statusExpiresAt DateTime?
  dndUntil        DateTime?
  setAway         Boolean    @default(false)
  pushPreviews    Boolean    @default(true)
  quietStart      Int?       // minutes after midnight in timeZone, 0 to 1439
  quietEnd        Int?
}

model Notification {
  // ...existing fields
  conversationId String?
  messageId      String?
  conversation   Conversation? @relation(fields: [conversationId], references: [id], onDelete: SetNull)
  message        Message?      @relation(fields: [messageId], references: [id], onDelete: SetNull)
  @@index([recipientUserId, conversationId, readAt])
}

model Decision {
  // ...existing and H2 fields
  sourceMessageId      String?   // promoted from a message or created by /decide
  sourceConversationId String?   // kept when the message goes; the link opens only for participants
  sourcePollId         String?   @unique
  sourceMessage        Message?      @relation("DecisionSourceMessage", fields: [sourceMessageId], references: [id], onDelete: SetNull)
  sourcePoll           Poll?         @relation("DecisionSourcePoll", fields: [sourcePollId], references: [id], onDelete: SetNull)
  @@index([sourceMessageId])
}

model Reaction {
  // ...existing fields
  messageId String?
  message   Message? @relation(fields: [messageId], references: [id], onDelete: Cascade)
  @@unique([messageId, userId, emoji])
}

model Attachment {
  // ...existing fields
  messageId String?
  message   Message? @relation(fields: [messageId], references: [id], onDelete: Cascade)
  @@index([messageId, position])
}

model Conversation {
  id             String           @id @default(cuid())
  workspaceId    String
  kind           ConversationKind
  name           String?          // channels only, lower-case (FRD FR-2)
  topic          String?          // up to 250
  description    String?          // up to 1,000
  isGeneral      Boolean          @default(false)
  dmKey          String?          // DIRECT and GROUP: participant ids sorted and joined by ","
  memberCount    Int              @default(0)
  createdById    String?
  createdByLabel String
  archivedAt     DateTime?
  archivedById   String?
  lastMessageAt  DateTime?
  createdAt      DateTime         @default(now())
  updatedAt      DateTime         @updatedAt
  workspace      Workspace        @relation(fields: [workspaceId], references: [id], onDelete: Cascade)
  members        ConversationMember[]
  messages       Message[]
  polls          Poll[]
  scheduled      ScheduledMessage[]
  notifications  Notification[]
  @@unique([workspaceId, id])
  @@unique([workspaceId, name])
  @@unique([workspaceId, dmKey])
  @@index([workspaceId, kind, archivedAt])
}

model ConversationMember {
  conversationId String
  workspaceId    String
  userId         String
  joinedAt       DateTime                 @default(now())
  lastReadAt     DateTime                 @default(now())
  notifyLevel    ConversationNotifyLevel? // null: MENTIONS for channels, ALL for DIRECT and GROUP
  hiddenAt       DateTime?                // "Close" in the sidebar; cleared by a newer message
  conversation   Conversation    @relation(fields: [workspaceId, conversationId], references: [workspaceId, id], onDelete: Cascade)
  // Leaving the workspace removes every conversation membership with it (FR-67).
  membership     WorkspaceMember @relation(fields: [workspaceId, userId], references: [workspaceId, userId], onDelete: Cascade)
  @@id([conversationId, userId])
  @@index([userId, workspaceId])
}

model Message {
  id                 String      @id @default(cuid())
  workspaceId        String
  conversationId     String
  authorId           String?
  authorLabel        String
  kind               MessageKind @default(USER)
  body               String      // 0 to 4,000; "" once deleted
  metadata           Json?       // SYSTEM: { action, userIds?, name?, topic?, discussionId? }; DECISION: { decisionId }
  replyToId          String?
  clientNonce        String?
  scheduledMessageId String?     @unique
  editCount          Int         @default(0)
  editedAt           DateTime?
  deletedAt          DateTime?
  deletedById        String?
  createdAt          DateTime    @default(dbgenerated("clock_timestamp()"))
  updatedAt          DateTime    @updatedAt
  conversation       Conversation @relation(fields: [workspaceId, conversationId], references: [workspaceId, id], onDelete: Cascade)
  author             User?        @relation("MessageAuthor", fields: [authorId], references: [id], onDelete: SetNull)
  replyTo            Message?     @relation("MessageReplies", fields: [replyToId], references: [id], onDelete: SetNull)
  replies            Message[]    @relation("MessageReplies")
  revisions          MessageRevision[]
  mentions           MessageMention[]
  reactions          Reaction[]
  attachments        Attachment[]
  poll               Poll?
  promotedDecisions  Decision[]   @relation("DecisionSourceMessage")
  searchVector       Unsupported("tsvector")? @default(dbgenerated())
  @@unique([workspaceId, id])
  @@unique([authorId, clientNonce])
  @@index([conversationId, createdAt(sort: Desc), id(sort: Desc)])
  @@index([searchVector], type: Gin)
}

model MessageRevision {
  id        String   @id @default(cuid())
  messageId String
  body      String
  editorId  String?
  createdAt DateTime @default(now())
  message   Message  @relation(fields: [messageId], references: [id], onDelete: Cascade)
  @@index([messageId, createdAt])
}

model MessageMention {
  messageId      String
  conversationId String
  userId         String
  createdAt      DateTime @default(now())   // the message's createdAt, copied
  message        Message  @relation(fields: [messageId], references: [id], onDelete: Cascade)
  @@id([messageId, userId])
  @@index([userId, conversationId, createdAt])
}

model Poll {
  id                  String    @id @default(cuid())
  workspaceId         String
  conversationId      String?
  messageId           String?   @unique
  discussionId        String?
  commentId           String?   @unique
  question            String    // 1 to 300
  multiple            Boolean   @default(false)
  anonymous           Boolean   @default(false)
  closesAt            DateTime?
  closedAt            DateTime?
  closedById          String?
  closedByLabel       String?
  createdById         String?
  createdByLabel      String
  armedFor            DateTime? // closesAt that QStash was armed for
  createdAt           DateTime  @default(now())
  updatedAt           DateTime  @updatedAt
  conversation        Conversation? @relation(fields: [conversationId], references: [id], onDelete: Cascade)
  message             Message?      @relation(fields: [messageId], references: [id], onDelete: Cascade)
  comment             Comment?      @relation(fields: [commentId], references: [id], onDelete: Cascade)
  options             PollOption[]
  votes               PollVote[]
  convertedTo         Decision?     @relation("DecisionSourcePoll")
  @@index([workspaceId])
}

model PollOption {
  id       String @id @default(cuid())
  pollId   String
  position Int
  label    String // 1 to 120
  poll     Poll   @relation(fields: [pollId], references: [id], onDelete: Cascade)
  votes    PollVote[]
  @@unique([pollId, position])
}

model PollVote {
  id        String   @id @default(cuid())
  pollId    String
  optionId  String
  userId    String?  // null after erasure; never returned for anonymous polls
  createdAt DateTime @default(now())
  poll      Poll       @relation(fields: [pollId], references: [id], onDelete: Cascade)
  option    PollOption @relation(fields: [optionId], references: [id], onDelete: Cascade)
  @@unique([optionId, userId])
  @@index([pollId, userId])
}

model ScheduledMessage {
  id              String          @id @default(cuid())
  workspaceId     String
  authorId        String
  conversationId  String?
  discussionId    String?
  parentCommentId String?
  body            String          // 1 to 4,000 (conversations) or the reply limit (discussions)
  sendAt          DateTime
  timeZone        String
  status          ScheduledStatus @default(PENDING)
  failureReason   String?         // LEFT, REMOVED, ARCHIVED, DELETED, NO_ACCESS
  sentMessageId   String?
  sentCommentId   String?
  armedFor        DateTime?
  createdAt       DateTime        @default(now())
  updatedAt       DateTime        @updatedAt
  conversation    Conversation?   @relation(fields: [conversationId], references: [id], onDelete: SetNull)
  @@index([status, sendAt])
  @@index([authorId, status, sendAt])
}

model Reminder {
  id           String         @id @default(cuid())
  workspaceId  String
  userId       String
  note         String?        // up to 300; required when no item
  remindAt     DateTime
  status       ReminderStatus @default(PENDING)
  messageId    String?
  commentId    String?
  discussionId String?
  decisionId   String?
  firedAt      DateTime?
  doneAt       DateTime?
  snoozeCount  Int            @default(0)
  armedFor     DateTime?
  createdAt    DateTime       @default(now())
  updatedAt    DateTime       @updatedAt
  // Item relations use onDelete: SetNull: a reminder about a deleted item still fires.
  @@index([status, remindAt])
  @@index([userId, status, remindAt])
}

model PushSubscription {
  id            String    @id @default(cuid())
  userId        String
  endpoint      String    @unique
  p256dh        String
  auth          String
  deviceLabel   String    // "Chrome on Windows"
  createdAt     DateTime  @default(now())
  lastSuccessAt DateTime?
  user          User      @relation(fields: [userId], references: [id], onDelete: Cascade)
  @@index([userId])
}
```

Hand-written SQL in the migration:

- **CHECKs:** `Conversation`: channels have a name matching `^[a-z0-9_-]{1,80}$` and no `dmKey`; DIRECT and GROUP have a `dmKey` and no name; `isGeneral` only on PUBLIC_CHANNEL. One #general per workspace: `CREATE UNIQUE INDEX ... ON "Conversation"("workspaceId") WHERE "isGeneral"`. `Message`: `length(body) <= 4000`. `Poll`: `num_nonnulls("messageId", "commentId") = 1`. `PollOption`: label length 1 to 120. `ScheduledMessage`: `num_nonnulls("conversationId", "discussionId") = 1`. `Reminder`: `num_nonnulls("messageId", "commentId", "discussionId", "decisionId") <= 1` and `note IS NOT NULL OR num_nonnulls(...) = 1`. `UserPreference`: quiet hours both set or both null, 0 to 1439.
- **Relaxed CHECKs:** drop and re-add `Reaction`'s target CHECK as `num_nonnulls("discussionId", "commentId", "messageId") = 1`, and `Attachment_target_check` with `messageId` added. The emoji CHECK is unchanged.
- **Search:** `Message.searchVector` generated as `to_tsvector('simple', coalesce("body", ''))` with its GIN index (the same `simple` configuration as the other vectors).
- **Partial indexes** for the due runner: `Poll("closesAt") WHERE "closedAt" IS NULL AND "closesAt" IS NOT NULL`; `ScheduledMessage("sendAt") WHERE "status" = 'PENDING'`; `Reminder("remindAt") WHERE "status" = 'PENDING'`.
- **Backfill:** for every workspace, insert a PUBLIC_CHANNEL `general` with `isGeneral = true`, `createdByLabel = 'Commons'`, and a `ConversationMember` row for every current member (`lastReadAt = now()`, so nobody starts with unread messages), then set `memberCount`.
- **Message ordering:** `createdAt` defaults to `clock_timestamp()` so several messages written in one transaction (a system line and a message) keep their order; ties break on `id`.

## APIs

All procedures are `protectedProcedure` behind `limited(routeKey, n)` (NFR-9 budgets) and `execute(...)`, inputs from `@repo/validators`. Row 1 registers every router in `root.ts` with its final inputs; each procedure throws `SERVICE_UNAVAILABLE` until its row fills it (the H2 `notBuiltYet()` pattern).

| Router (file) | Procedures | Row |
| --- | --- | --- |
| `channel` (`channel.router.ts`) | `create`, `browse`, `join`, `leave`, `addMembers`, `removeMember`, `members`, `update` (name, topic, description), `archive`, `unarchive`, `creationPolicy`, `setCreationPolicy` | 2 |
| `conversation` (`conversation.router.ts`) | `list` (sidebar summaries with unread and mention counts), `get`, `markRead`, `markUnread`, `setNotifyLevel`, `hide` | 3 |
| `message` (`message.router.ts`) | `list` (cursor, 50), `since` (after a cursor, up to 100), `get`, `send`, `edit`, `delete`, `history`, `react`, `moveToDiscussion` | 3 |
| `direct` (`direct.router.ts`) | `open` (people → existing conversation id or a draft key), `sendFirst` (creates the conversation with its first message), `candidates` (member picker with presence) | 4 |
| `presence` (`presence.router.ts`) | `set` (active, idle, hidden), `list` (local driver states for a workspace), `statuses` (DND and status for a workspace's members), `setStatus`, `clearStatus`, `setDnd`, `setAway`, `typing` | 5 |
| `poll` (`poll.router.ts`) | `create` (in a conversation or as a discussion reply), `get`, `vote`, `close`, `convertDraft` (prefill for the decision form) | 6 |
| `schedule` (`schedule.router.ts`) | `create`, `list`, `edit`, `sendNow`, `cancel`, `count` | 7 |
| `reminder` (`reminder.router.ts`) | `create`, `list`, `edit`, `done`, `snooze`, `delete` | 7 |
| `slash` (`slash.router.ts`) | `decide` (posts the decision card and creates the proposal) | 8 |
| `push` (`push.router.ts`) | `config` (public VAPID key, whether push is set up), `subscribe`, `unsubscribe`, `devices`, `remove`, `test`, `settings`, `setSettings` (previews, quiet hours) | 9 |
| `decision` (existing) | `create` accepts `sourceMessageId` + `sourceQuote`, or `sourcePollId` (exactly one source: discussion, comment, message or poll) | 1 |
| `search` (existing) | `query` accepts type `MESSAGE` | 2 |
| Route `app/api/realtime/due/route.ts` | POST from QStash (signature checked): `{ kind: "message" \| "reminder" \| "poll", id }` | 7 |
| Route `app/api/realtime/sweep/route.ts` | POST with `DIGEST_RUN_SECRET`: runs due work for up to 45 seconds, arms the next 7 days, answers `{ done }` | 7 |
| Route `app/api/realtime/presence/route.ts` | POST beacon on `pagehide` (`hidden`), same-origin cookie auth | 5 |
| Route `app/api/push/opened/route.ts` | POST from the service worker: marks the notification read | 9 |

Output types row 1 writes in the validators package so UI rows can build against them before the services exist: `ConversationSummary`, `ConversationDetail`, `MessageItem` (with `author`, `kind`, `body`, `metadata`, `replyTo`, `reactions`, `attachments`, `poll` id, `promotedDecision`, `editedAt`, `deletedAt`), `PollView`, `ScheduledItem`, `ReminderItem`, `PresenceState`, `MemberStatus`, `PushDevice`.

## Shared server modules (row 1, complete, not stubs)

- `server/services/conversation.access.ts`: `requireConversation(tx, userId, conversationId, mode)` where mode is `read` (public channel member of the workspace, or participant) or `post` (participant, not archived); `isParticipant`; `participantIds`. Every H3 service uses it (NFR-7). Throws NOT_FOUND for private conversations the caller cannot see (never FORBIDDEN, which would confirm existence).
- `server/services/conversation-membership.ts`: `ensureGeneralChannel(tx, workspaceId, ownerId)` (called from `workspaceService.create`), `joinDefaultChannels(tx, workspaceId, userId)` (called where members are added: `addMember`, invite acceptance), and `afterMemberLeft(tx, workspaceId, userId)` (marks their pending scheduled messages in that workspace FAILED with REMOVED, deletes reminders there, archives private channels left empty; the membership rows go by cascade). Row 1 adds the one-line calls in `workspace.service.ts` (create, addMember, removeMember, leave), `invite.service.ts` and `account.service.ts` (erasure loop) beside `withdrawReviewsForMember`.
- `server/realtime/audience.ts`: `emitConversation(conversation, notice)`: a public channel → one notice with `w` and `t`; private, direct and group → one notice per participant with `w`, `u`, `t` and `s: "p"`. All message, typing, read and poll notices go through it.
- `server/realtime/qstash.ts`: `arm(kind, id, dueAt)` (no-op without `QSTASH_TOKEN`; never throws; returns whether armed) and `verifyQStash(request)`; written in row 1 so rows 6 and 7 share it.
- `lib/realtime/labels.ts` (conversation labels, FRD States and copy), `lib/realtime/limits.ts` (MAX_MESSAGE 4,000, GROUP_MAX 9, TYPING_MAX_PARTICIPANTS 50, TYPING_ENABLED true, BROADCAST_MAX 50, PENDING_SCHEDULED_MAX 100, PENDING_REMINDERS_MAX 200, PUSH_DEVICES_MAX 10), `lib/realtime/zoned.ts` (wall time in a time zone ↔ UTC with `Intl`, presets "tomorrow 09:00", "next Monday 09:00"; used by rows 5, 7 and 8).

## Background work

- **Due runner** (`server/services/realtime-due.service.ts`, row 7): `runDueItem(kind, id, now)` and `runDue(now, deadline)`. Each item is claimed in its own transaction with `SELECT ... FOR UPDATE SKIP LOCKED` where status is pending and due ≤ now + 5 seconds:
  - **Scheduled message:** re-check access with `requireConversation(..., "post")` (or the discussion still exists and the author is a member); on success post through `messageService.send` (or `commentService.create`) inside the same transaction with `scheduledMessageId` set, and mark SENT; on failure mark FAILED with the reason and plan SCHEDULED_SEND_FAILED. Notifications and notices go out after commit as for any send.
  - **Reminder:** mark FIRED and plan REMINDER_DUE (dedupe key `reminder:<id>:<remindAt epoch>`, so a snooze fires again).
  - **Poll closing:** `pollService.closeDue(tx, pollId, now)` closes, writes POLL_CLOSED (non-private) and plans POLL_CLOSED for the creator.
  - Then `runDue` arms unarmed pending items due within 7 days, in pages of 100 (`armedFor IS DISTINCT FROM dueAt`).
- **Arming** happens on create, edit and snooze (rows 6 and 7) through `arm()`; a refusal leaves `armedFor` null and the sweep picks it up.
- **Workflow** `.github/workflows/realtime-sweep.yml` (row 7): `*/5 * * * *` and `workflow_dispatch`, POSTs `/api/realtime/sweep` with `DIGEST_RUN_SECRET` until `done`, exits quietly when the secret is not set (like `daily-digest.yml`).
- **Message notifications** (row 3): `message.send` publishes a `message_created` notification event; the consumer's `planMessageDeliveries` (in `server/services/message.notifications.ts`) resolves participants, levels (FR-25), mentions (stored in `MessageMention` at send, including @channel and @here expansion; @here reads presence states from Redis) and writes DIRECT_MESSAGE or CHANNEL_MESSAGE with dedupe key `msg:<conversationId>:<recipient>:<lastReadAt epoch>` (one per unread burst) and MENTION with `mention:<messageId>:<recipient>`. `conversation.markRead` marks that conversation's notifications read.
- **Push** (row 9): where `notification.processor.ts` writes notification rows, newly inserted rows of push kinds (FRD FR-59) go to `pushService.deliverForNotifications(rows)`. It skips a person who is visible (Redis presence key `presence:<userId>` with `visible: true`, written by `presence.set`, expiring after 6 minutes), in DND (`dndUntil > now`) or in quiet hours (`timeZone`, `quietStart`, `quietEnd`); collapses per conversation with `SET NX EX 30` on `push:<userId>:<conversationId>`; sends with `web-push` (`TTL` 3,600, `urgency` high for DIRECT_MESSAGE and MENTION, `topic` = conversation id so the push service replaces older ones); deletes subscriptions answering 404 or 410; logs other failures to Sentry without retrying (in-app delivery is never blocked). The payload is `{ title, body, url, tag, notificationId }`; with previews off the body is generic.
- **Status expiry and DND end** need no job: readers compare the expiry with now, and the presence row sets a client timer to refetch at the earliest expiry.
- **No new cache.** Unread counts are indexed reads; the client relies on notices to refetch.

## Live updates

- `packages/validators/src/live.ts` (row 1): `LIVE_KINDS` gains `conversation.changed`, `conversation.read`, `message.created`, `message.updated`, `typing`, `presence.changed`, `poll.changed`, `schedule.changed`, `reminder.changed`, `push.changed`. The notice gains optional `t` (conversation id), `p` (poll id) and `s` (`"p"`: private). `channelsFor` returns only `user:<u>` when `s` is `"p"`.
- `server/live/drivers.ts` and `token.ts` (row 1): the capability becomes `{ "user:<u>": ["subscribe"], "ws:<w>": ["subscribe", "presence"] }`.
- `components/live/LiveProvider.tsx` (row 1): exports `useLiveConnection()` (the Ably realtime client or the local transport) so row 5's `PresenceProvider` can use the same connection; `typing` notices are passed to listeners and never refetch anything.
- `server/live/fromActivity.ts` (row 1): CHANNEL_* → `conversation.changed` with `t`; POLL_* → `poll.changed` with `p` (and `d` for discussion polls); DECISION_PROMOTED_FROM_MESSAGE → `decision.proposed` with `x` only (no `t`, so a private source is not revealed; the service emits a private `message.updated` for the promoted message's badge).
- `lib/live/rules.ts` (row 1):
  - `conversation.changed` → `conversation.list` (w), `conversation.get` (t → `conversationId`), `channel.browse` (w), `channel.members` (t), `search.query`.
  - `message.created` → `conversation.list` (w), `home.needsYou`. The open view appends through `message.since`; `message.list` is deliberately not refetched by rules (it would refetch every loaded page).
  - `message.updated` → `conversation.list` (w), `search.query`, `message.history` (c → `messageId`); the open view refetches `message.get` for `c`.
  - `conversation.read` (personal) → `conversation.list`, `notification.listForUser`, `home.needsYou`.
  - `typing` → none (listener only).
  - `presence.changed` → `presence.statuses` (w), `presence.list` (w), `workspace.listMembers` (w), `direct.candidates` (w).
  - `poll.changed` → `poll.get` (p → `pollId`), `comment.listByDiscussion` (d).
  - `schedule.changed` (personal) → `schedule.list`, `schedule.count`; `reminder.changed` (personal) → `reminder.list`, `home.needsYou`; `push.changed` (personal) → `push.devices`, `push.settings`.
  - Existing `decision.proposed` is unchanged; a promoted message's badge refreshes through the private-safe `message.updated` the service emits.
- Each row's Playwright test checks a second browser context updates (two members) and, for private conversations, that a non-participant's context receives no notice (FR-66, NFR-2).

## Client

| Area | Files |
| --- | --- |
| Conversation page and view | Route `app/(workspace)/workspace/[workspaceId]/c/[conversationId]/page.tsx`; `components/conversation/ConversationView.tsx` (log region, day dividers, grouping, "New messages" line, jump pill, older pages with `useScrollAnchor`), `MessageItem.tsx`, `MessageMenu.tsx`, `Composer.tsx` (on `MentionTextarea` and `MarkdownField`; Enter sends, Shift+Enter new line, Up edits last, files via `useAttachments`, `visualViewport` on phones), `QuoteBlock.tsx`, `MoveToDiscussionDialog.tsx`, `hooks/useConversation.ts` (infinite `message.list`, `message.since` on `message.created`, optimistic send with nonce, `markRead` when at the bottom and visible) |
| Channels | `components/channel/ChannelsNav.tsx`, `CreateChannelDialog.tsx`, `BrowseChannels.tsx` (route `.../channels/page.tsx`), `ChannelHeader.tsx`, `ChannelDetails.tsx` (About, People, Settings), `ChannelJoinBar.tsx`, `ChannelCreationSetting.tsx` |
| Direct messages | `components/direct/DirectMessagesNav.tsx`, `NewMessageDialog.tsx`, `DirectHeader.tsx`, `MessageButton.tsx` |
| Presence | `components/presence/PresenceProvider.tsx` (Ably presence or local states; idle timer, visibility, `presence.set` on transitions and every 5 minutes while visible, `sendBeacon` on `pagehide`), `PresenceDot.tsx`, `StatusMenu.tsx`, `StatusText.tsx`, `TypingIndicator.tsx`, `hooks/useTypingEmitter.ts` |
| Polls | `components/poll/PollButton.tsx`, `PollDialog.tsx`, `PollCard.tsx` (radio or checkbox group, results as text plus bars, voters, close, convert) |
| Scheduling | `components/scheduling/SendLaterButton.tsx`, `TimePicker.tsx`, `RemindMeItem.tsx`, `ScheduledList.tsx`, `RemindersList.tsx`, `ReminderNeedActions.tsx`; routes `app/(workspace)/scheduled/page.tsx`, `scheduled/reminders/page.tsx` |
| Slash commands | `lib/slash/registry.ts`, `parse.ts`, `when.ts`, `components/slash/SlashMenu.tsx`, `SlashHelpDialog.tsx` |
| PWA and push | `app/manifest.ts`, `public/sw.js`, `public/icons/*` (192, 512, maskable 512, monochrome badge 96), `app/offline/page.tsx`, `components/pwa/ServiceWorkerRegistrar.tsx`, `InstallItem.tsx`, `InstallBanner.tsx`, `PushSettings.tsx`, route `app/(workspace)/settings/notifications/devices/page.tsx` |

**Cross-row stubs.** Every component, hook or service one row needs from another is created by row 1 as a typed stub with its final props or signature (components render nothing; services throw `SERVICE_UNAVAILABLE`, except `pollService.closeDue` which returns without work). The owning row replaces the stub body. Stubs: `ConversationView`, `Composer`, `MessageItem`, `messageService.send`/`postSystem`, `planMessageDeliveries` (returns `[]`), `messageNeeds` (row 3); `ChannelHeader`, `ChannelJoinBar`, `ChannelsNav`, `ChannelCreationSetting` (row 2); `DirectHeader`, `DirectMessagesNav`, `MessageButton` (row 4); `PresenceProvider`, `PresenceDot`, `StatusMenu`, `TypingIndicator`, `useTypingEmitter` (row 5); `PollButton`, `PollCard`, `pollService.closeDue` (row 6); `SendLaterButton`, `RemindMeItem`, `ReminderNeedActions`, `reminderNeeds` (row 7); `SlashMenu` (row 8); `ServiceWorkerRegistrar`, `InstallItem`, `pushService.deliverForNotifications` (no-op) (row 9).

**Slot lists.** Each shared file gets a marked list, one placeholder line per row; a row replaces only its own line, so parallel rows conflict only on adjacent single lines, resolved on rebase (the H2 pattern):

```tsx
{/* H3 slots (<place>): real-time rows replace their own placeholder with one line. */}
{/* H3 row 2: <ChannelsNav workspaceId={workspaceId} collapsed={collapsed} onNavigate={onNavigate} /> */}
{/* /H3 slots */}
```

| Shared file | Slots |
| --- | --- |
| `components/workspace/WorkspaceNavigation.tsx` | workspace section: row 2 `ChannelsNav`, row 4 `DirectMessagesNav`; global items: row 7 "Scheduled" |
| `components/shell/WorkspaceAppShell.tsx` | providers: row 5 `PresenceProvider`, row 9 `ServiceWorkerRegistrar` |
| `components/shell/AccountMenu.tsx` | row 5 `StatusMenu`, row 9 `InstallItem` |
| Conversation page (row 3 owns after row 1) | header: row 2 `ChannelHeader`, row 4 `DirectHeader`; footer: row 2 `ChannelJoinBar`, row 5 `TypingIndicator` |
| `components/conversation/Composer.tsx` (row 3 owns after row 1) | row 5 `useTypingEmitter`, row 6 `PollButton`, row 7 `SendLaterButton`, row 8 `SlashMenu` |
| `components/conversation/MessageItem.tsx` (row 3 owns after row 1) | body: row 6 `PollCard`; menu: row 7 `RemindMeItem` |
| `components/comment/CreateCommentForm.tsx` | row 6 `PollButton`, row 7 `SendLaterButton`, row 8 `SlashMenu` |
| `components/comment/CommentList.tsx` | comment body: row 6 `PollCard`; menu: row 7 `RemindMeItem` |
| `components/discussion/DiscussionContext.tsx` | actions: row 7 `RemindMeItem` |
| `app/(workspace)/workspace/[workspaceId]/decisions/[decisionId]/page.tsx` | record body: row 3 "From a message", row 6 "From a poll"; actions: row 7 `RemindMeItem` |
| `components/decision/CreateDecisionForm.tsx` | prefill: row 3 `?fromMessage=&quote=`, row 6 `?fromPoll=` |
| `components/home/HomePage.tsx` | needs actions: row 7 `ReminderNeedActions` |
| `server/services/home.service.ts` | `needsYou` sources: row 3 `messageNeeds`, row 7 `reminderNeeds` |
| `components/workspace/WorkspaceMembersPanel.tsx` | per member: row 4 `MessageButton`, row 5 `PresenceDot` |
| `components/workspace/WorkspaceSettings.tsx` | row 2 `ChannelCreationSetting` |
| `components/command/commandItems.ts` | row 2 channels and people |
| Settings notifications navigation | row 9 "Devices and push" |
| `app/layout.tsx` | row 9 `viewport.themeColor` and Apple web app meta |

Design follows `docs/DESIGN_SYSTEM.md` (dashboard layout, full width, Canopy tokens), light and dark, phone to desktop. Conversations use the full content width with the composer pinned to the bottom; on phones the sidebar sections live in the existing drawer and the conversation is full screen.

## Security and privacy

- **Access:** every query and mutation goes through `requireConversation`; private conversations answer NOT_FOUND to non-participants. Managers have no read bypass (PRD decision).
- **Notices:** private-scope notices are published only on participants' user channels (`s: "p"`); the publish test asserts no `ws:` channel receives them. Typing follows the same audience.
- **Ably capability:** the only change is `presence` on `ws:` channels. Presence data is validated on receipt (`{ s }` only).
- **Search:** the MESSAGE branch joins `Conversation` and requires either a public channel in a workspace the searcher belongs to, or a `ConversationMember` row for them; deleted messages excluded; snippets come from `ts_headline` over the body like other types.
- **Activity:** events only for public channels and non-private polls; summaries carry names of public channels and never message text.
- **Promote from private:** the decision stores `sourceQuote` (visible to the workspace by design, with the warning) and `sourceConversationId`; the record page renders the link only when `requireConversation(read)` passes for the viewer, otherwise "From a private conversation".
- **Markdown:** messages render through the existing sanitized `Markdown` component (no raw HTML, no images, safe links).
- **QStash:** `/api/realtime/due` verifies `Upstash-Signature` with `Receiver` from `@upstash/qstash` using `QSTASH_CURRENT_SIGNING_KEY` and `QSTASH_NEXT_SIGNING_KEY`; unsigned or invalid calls get 401. The body carries only a kind and an id; the runner re-reads everything.
- **Push:** VAPID private key only on the server; endpoints are stored as given (they are capability URLs; deleted on sign-out on that device and on erasure); payloads are encrypted by `web-push` (RFC 8291) and contain only what the person would see in-app.
- **Service worker:** same-origin, scope `/`, never caches `/api/*` or HTML with personal data except the static offline page; `Cache-Control: no-cache` on `sw.js` so updates arrive.
- **Rate limits:** NFR-9 budgets with `createRateLimitGuard`; typing additionally throttled by `SET NX EX 3`.
- **Export and erasure:** row 10 (FR-68).

## Performance

- `conversation.list`: one query over `ConversationMember` for the user and workspace with two lateral counts capped at 100 (unread over `Message(conversationId, createdAt desc)`, mentions over `MessageMention(userId, conversationId, createdAt)`); target under 150 ms p95 with 50 conversations.
- `message.list` and `message.since`: keyset pagination on `(createdAt, id)`; reactions, attachments, reply quotes and poll ids loaded in batched follow-up queries for the page; target under 200 ms p95 on 100,000 messages.
- Send: one transaction (insert message, mentions, update `lastMessageAt` and the sender's read point, clear `hiddenAt` for participants) then notices; notification fan-out in the queue.
- NFR-3 seeded test (row 3): 100,000 messages across 60 conversations, 20 calls per endpoint, assert p95 in CI. Send-to-visible measured in Playwright with the local driver.

## Alternatives considered

- **Separate Channel and DirectConversation tables:** clearer names, but messages, unread state, polls, notifications and search would each need two paths. One `Conversation` with a kind is how most chat products model it.
- **Message content over Ably, or per-conversation Ably channels:** rejected above (privacy, the 200 concurrent channels limit, token churn on every new conversation, no local-driver parity).
- **Typing through Ably presence:** rejected above.
- **Presence in Postgres:** write-heavy for a value that changes every few minutes; Ably presence plus a Redis mirror costs nothing extra.
- **Threads in channels:** a second message tree, notifications and unread state per thread; "Move to a discussion" covers the need in Commons' own way. January list.
- **Vercel Queues delayed messages for scheduling:** Vercel Queues already carries notification fan-out, but it is a queue with bounded retention, not a scheduler for times days ahead; QStash is built for delayed delivery and is free at this scale.
- **chrono-node for `/remind` times:** capable but about 200 KB and more permissive than wanted; an in-repo grammar (FRD FR-51) is small, predictable and fully unit-tested, and anything unclear falls back to the picker.

## Test plan

| Requirement | Suite | Test |
| --- | --- | --- |
| FR-48 to FR-55 | unit (`lib/slash/parse.test.ts`, `lib/slash/when.test.ts`, `lib/slash/registry.test.ts`) | Every command and its arguments; `//` escape; time grammar across zones and DST, past times roll forward, unclear input returns null |
| Labels, zones, limits | unit (`lib/realtime/labels.test.ts`, `lib/realtime/zoned.test.ts`) | Conversation labels; wall time ↔ UTC around DST; presets |
| Live scope | node (`server/live/live.test.mjs`, extended in row 1) | `s: "p"` notices publish only on user channels; capability includes presence on `ws:` only; new kinds validate; `rules.paths.test.mjs` finds every path named in the new rules |
| FR-8, FR-64 to FR-67, NFR-1, NFR-2, NFR-7 | real database (`server/api/real-time.integration.test.mjs`, row 1) | Migration backfill (#general with all members, no unread); `requireConversation` per kind and role; new members join #general; leaving the workspace cascades memberships and fails scheduled messages; decision with each source kind; activity mapping; private notices never on `ws:` |
| FR-1 to FR-10, FR-28, FR-29 | real database (`channel.integration.test.mjs`) | Names and uniqueness, policy setting, join, add, remove, leave, archive rules, #general protections, system lines, events only for public channels; search returns only visible messages (public, participant, not deleted, not other workspaces) |
| FR-16 to FR-27, NFR-3, NFR-12 | real database (`message.integration.test.mjs`) | Nonce idempotency (parallel retries), ordering, keyset pages without gaps under concurrent inserts, edit history, delete wipes text, files and history, reactions, quote of deleted, mentions incl. @channel/@here rules and non-participants, unread and mention counts, mark read and unread, notification levels and burst dedupe, promote with private source, move to discussion; seeded timing |
| FR-11 to FR-15 | real database (`direct.integration.test.mjs`) | One conversation per pair and per set under concurrency, created with first message only, self conversation, group size limits, leave group, hide and reappear |
| FR-30 to FR-34 | real database (`presence.integration.test.mjs`) | Redis states and expiry, statuses and DND expiry, typing throttle and audience, @here reads active states |
| FR-35 to FR-40 | real database (`poll.integration.test.mjs`) | Option and length limits, single and multiple choice, change vote, closed refuses votes, anonymous never returns voters (also through `poll.get` for managers), close once (manual and due, concurrently), convert once with the outcome and alternatives text, discussion polls |
| FR-41 to FR-47, NFR-6, NFR-11 | real database (`schedule.integration.test.mjs`) | Limits and time bounds; due runner sends once when called twice and concurrently (QStash plus sweep); stale QStash call after an edit is ignored; failures with each reason; reminders fire once per time, snooze fires again, done clears Needs you; QStash signature accepted and refused (signed with a test key) |
| FR-49 | real database (`slash.integration.test.mjs`) | `/decide` posts one card and one proposal linked to it, also from a discussion composer; permissions |
| FR-58 to FR-63 | real database (`push.integration.test.mjs`) | Subscribe and limit; delivery to a local fake push endpoint (asserts VAPID `Authorization` and encrypted body); skipped when visible, in DND, in quiet hours across midnight; collapse within 30 seconds; 410 deletes the subscription; previews off |
| FR-68 | `account.integration.test.mjs` (row 10) | Export contents; erasure keeps messages as "Former member", nulls votes, deletes scheduled, reminders, status and subscriptions |
| Components | Vitest (`components/conversation/*.test.tsx`, `channel`, `direct`, `presence`, `poll`, `scheduling`, `slash`, `pwa`) | Rendering, keyboard behaviour, accessible names (presence, badges, poll results), composer slots, slash listbox |
| F1 to F14, FR-66, NFR-5 | Playwright (`e2e/real-time/<area>.spec.ts`, one per row) | Each flow end to end with two members; second context updates live; private conversation notices not received by a third member; phone width |
| NFR-4 | `e2e/a11y.spec.ts` (row 10) | Conversation, browse, channel details, new message, poll card, scheduled list, devices settings, light and dark: 0 violations |
| FR-56, FR-57 | Playwright (`e2e/real-time/pwa.spec.ts`) | Manifest fields and icons served, service worker registers, offline page shown with the network off, `/api/*` not cached |
| FR-69 | Vitest (`SecurityChangelogRoadmap.test.tsx`, features page test) | Features describe H3, Roadmap shows H3 shipped, Changelog entry at release |

Row 1 adds the script `test:real-time-api` (`node --test --test-concurrency=1 "server/api/{real-time,channel,message,direct,presence,poll,schedule,slash,push}.integration.test.mjs"`) and its step in `.github/workflows/ci.yml`, and creates each suite file with a `test.todo` so the script runs before the owning row fills it. Real-database suites that need messages before row 3 merges insert rows with Prisma directly.

## Rollout

1. **Merge into `dev`:** row 1 first (migration, validators, stubs, rules, slots; the only visible change is #general existing in the data). Rows 2 to 9 in any order as their checks pass; row 3 is the one to merge first when possible, because rows 2, 4, 6 and 8 show their UI inside the conversation view. Row 10 last.
2. **Setup by the author** (all optional: without them the features degrade, never break):
   - **QStash** (Upstash console → QStash, same account as Redis): `QSTASH_TOKEN`, `QSTASH_CURRENT_SIGNING_KEY`, `QSTASH_NEXT_SIGNING_KEY` in Vercel (Production). `QSTASH_URL` only if the console shows a regional URL other than the default. Without them, scheduled items run from the 5-minute sweep.
   - **Web push:** run `npx web-push generate-vapid-keys` once, then add `VAPID_PUBLIC_KEY`, `VAPID_PRIVATE_KEY` and `VAPID_SUBJECT` (a `mailto:` address for push services to contact, for example the author's contact address) in Vercel (Production and Preview). Without them, Devices and push says "Push isn't set up on this server yet."
   - **GitHub:** no new secret; the sweep reuses `DIGEST_RUN_SECRET`.
   - The live driver needs no change (Ably key already set); the token capability change takes effect as tokens refresh (30 minutes) or on reload.
3. **Release (author's go):** `migrate-production.yml` runs `20261231_real_time` with approval, then the deploy. Changelog entry: "Real time: channels, direct messages, polls, reminders and push".
4. **Backing out:** the migration is additive; UI rows can be reverted independently; the sweep workflow can be disabled; setting `TYPING_ENABLED` to false in `lib/realtime/limits.ts` stops typing notices (NFR-10).

## Delivery plan

Row 1 merges first; rows 2 to 9 are built in parallel, each in its own worktree and branch, and merged one at a time when all checks pass (rebasing on the slot-list lines); row 10 last. One issue per row. Every row's pull request states its live rule and includes a two-context Playwright check (live updates by default).

| # | Pull request | Owns | Covers | Tests | Live rule |
| --- | --- | --- | --- | --- | --- |
| 1 | `Commons: Real time: data, validators, stub routers, live rules and slots (H3 FR-8, FR-64 to FR-67)` | `prisma/schema.prisma`, migration `20261231_real_time` (with backfill and hand-written SQL); `packages/validators/src/conversation.ts`, `message.ts`, `poll.ts`, `scheduling.ts`, `presence.ts`, `push.ts`, `slash.ts` (inputs and output types), edits to `live.ts`, `search.ts` (`MESSAGE`), `decision.ts` (new sources), `preferences.ts`, `index.ts`; `server/env.ts` (QStash and VAPID variables, optional); `apps/commons/package.json` (`web-push`, `@upstash/qstash`, `test:real-time-api`) and the lockfile; `.github/workflows/ci.yml` step; `server/services/conversation.access.ts`, `conversation-membership.ts` and their one-line calls in `workspace.service.ts`, `invite.service.ts`, `account.service.ts`; `server/realtime/audience.ts`, `server/realtime/qstash.ts`; `lib/realtime/labels.ts`, `limits.ts`, `zoned.ts`; `decision.service.ts` (sourceMessageId, sourceConversationId, sourcePollId, source title "#name" or "A direct message"); `notification.service.ts` (new kinds, the generic direct-recipient event, the `message_created` event and its call to the stub planner), `notification.preferences.ts` (`ABOUT_YOU` additions), notification links in `NotificationDropdown.tsx`, `NeedKind` additions in `home.service.ts` with its slot list; `RecentActivity.tsx` sentences; `server/live/fromActivity.ts`, `drivers.ts`, `token.ts`, `lib/live/rules.ts`, `LiveProvider.tsx` (`useLiveConnection`); every new router as a stub with final inputs and `root.ts` registrations; every cross-row stub (Client); the conversation page shell; every slot list in the Slots table | FR-8 (data and joins), FR-64 (mappings), FR-65 (types and preferences), FR-66 (kinds, scope, rules), FR-67, NFR-1, NFR-2, NFR-7 | Vitest `lib/realtime/*.test.ts`; node `server/live/live.test.mjs`, `rules.paths.test.mjs`; real DB `real-time.integration.test.mjs`; empty suite files for rows 2 to 9 | Adds every kind, mapping and rule above; asserts private scope never reaches `ws:` |
| 2 | `Commons: Channels: create, browse, join, manage and archive channels, with message search and Cmd-K (H3 FR-1 to FR-10, FR-28, FR-29)` | `server/services/channel.service.ts`, `channel.router.ts`; `components/channel/*`; route `workspace/[workspaceId]/channels/page.tsx`; the MESSAGE branch in `search.service.ts` and its rendering in `components/search/SearchPage.tsx`; channels and people in `components/command/commandItems.ts` and `CommandPalette.tsx`; slot lines: `ChannelsNav`, `ChannelHeader`, `ChannelJoinBar`, `ChannelCreationSetting`, command items | FR-1 to FR-10, FR-28, FR-29, FR-64 (channel events) | `channel.integration.test.mjs`; Vitest `components/channel/*.test.tsx`; Playwright `e2e/real-time/channels.spec.ts` | `conversation.changed` from CHANNEL_* events; system lines arrive as `message.created` |
| 3 | `Commons: Messages: conversation view, composer, send, edit, delete, reactions, files, mentions, unread, promote and move to a discussion (H3 FR-16 to FR-27)` | `server/services/message.service.ts`, `message.notifications.ts`, `conversation.service.ts`, `server/services/home.message-needs.ts`; `message.router.ts`, `conversation.router.ts`; `components/conversation/*`; `hooks/useConversation.ts`; the conversation page; reactions on messages (`reaction.service.ts` message target), attachments on messages (`attachment` message target in `server/services/files/*`); `CreateDecisionForm.tsx` `?fromMessage=` line; decision record "From a message" line; `messageNeeds` slot line | FR-16 to FR-27, FR-65 (message kinds), NFR-3, NFR-12 | `message.integration.test.mjs` (with the seeded timing test); Vitest `components/conversation/*.test.tsx`; Playwright `e2e/real-time/messages.spec.ts` | `message.created`, `message.updated`, `conversation.read` via `emitConversation`; view appends with `message.since` |
| 4 | `Commons: Direct messages: one-to-one, group and self conversations (H3 FR-11 to FR-15)` | `server/services/direct.service.ts`, `direct.router.ts`; `components/direct/*`; slot lines: `DirectMessagesNav`, `DirectHeader`, `MessageButton` in the members panel | FR-11 to FR-15 | `direct.integration.test.mjs`; Vitest `components/direct/*.test.tsx`; Playwright `e2e/real-time/direct.spec.ts` | `conversation.changed` (private scope) when a conversation is created or left |
| 5 | `Commons: Presence: presence, do not disturb, status and typing (H3 FR-30 to FR-34)` | `server/services/presence.service.ts`, `presence.router.ts`, route `app/api/realtime/presence/route.ts`; `components/presence/*`; `hooks/useTypingEmitter.ts`; slot lines: `PresenceProvider`, `StatusMenu`, `TypingIndicator`, `useTypingEmitter`, `PresenceDot` in the members panel | FR-30 to FR-34, NFR-10 | `presence.integration.test.mjs`; Vitest `components/presence/*.test.tsx`; Playwright `e2e/real-time/presence.spec.ts` (local driver) | Ably presence on `ws:`; `presence.changed` for status and DND (and local-driver states); `typing` via `emitConversation` |
| 6 | `Commons: Polls: polls in channels, conversations and discussions, convertible into decisions (H3 FR-35 to FR-40)` | `server/services/poll.service.ts`, `poll.router.ts`; `components/poll/*`; slot lines: `PollButton` (composer and reply form), `PollCard` (message and comment), `?fromPoll=` in `CreateDecisionForm.tsx`, decision record "From a poll" | FR-35 to FR-40, FR-64 (poll events) | `poll.integration.test.mjs`; Vitest `components/poll/*.test.tsx`; Playwright `e2e/real-time/polls.spec.ts` | `poll.changed` (activity for public; `emitConversation` for private); conversion through `decision.proposed` |
| 7 | `Commons: Scheduling: send later, reminders and the due runner (H3 FR-41 to FR-47)` | `server/services/schedule.service.ts`, `reminder.service.ts`, `realtime-due.service.ts`, `server/services/home.reminder-needs.ts`; `schedule.router.ts`, `reminder.router.ts`; routes `app/api/realtime/due/route.ts`, `app/api/realtime/sweep/route.ts`; `.github/workflows/realtime-sweep.yml`; `components/scheduling/*`; routes `app/(workspace)/scheduled/*`; slot lines: `SendLaterButton`, `RemindMeItem` (message, comment, discussion, decision), `ReminderNeedActions`, `reminderNeeds`, the "Scheduled" navigation item | FR-41 to FR-47, NFR-6, NFR-11 (QStash) | `schedule.integration.test.mjs`; Vitest `components/scheduling/*.test.tsx`; Playwright `e2e/real-time/scheduling.spec.ts` (runner invoked through the sweep route with the test secret) | `schedule.changed` and `reminder.changed` (personal); sends produce the usual `message.created` |
| 8 | `Commons: Slash commands: command menu and the H3 commands (H3 FR-48 to FR-55)` | `lib/slash/*`; `components/slash/*`; `server/services/slash.service.ts`, `slash.router.ts`; slot lines: `SlashMenu` in the composer and reply form | FR-48 to FR-55 | Vitest `lib/slash/*.test.ts`, `components/slash/*.test.tsx`; `slash.integration.test.mjs`; Playwright `e2e/real-time/slash.spec.ts` | Uses the target features' notices (`message.created`, `decision.proposed`, `presence.changed`, `reminder.changed`) |
| 9 | `Commons: Installable app: manifest, service worker, web push and devices (H3 FR-56 to FR-63)` | `app/manifest.ts`, `public/sw.js`, `public/icons/*`, `app/offline/page.tsx`; `server/services/push.service.ts`, `push.router.ts`, route `app/api/push/opened/route.ts`; the push call in `server/queue/notification.processor.ts`; `components/pwa/*`; route `settings/notifications/devices/page.tsx`; slot lines: `ServiceWorkerRegistrar`, `InstallItem`, settings navigation item, `app/layout.tsx` viewport | FR-56 to FR-63, NFR-11 (push) | `push.integration.test.mjs` (fake push endpoint); Vitest `components/pwa/*.test.tsx`; Playwright `e2e/real-time/pwa.spec.ts` | `push.changed` (personal) for devices and settings; app badge recomputed on `conversation.read` and `notification.created` |
| 10 | `Commons: Real time: export, erasure, landing pages and canvas boards (H3 FR-68, FR-69)` | `account.service.ts` export and erasure for H3 data; `app/(marketing)/features`, `roadmap` (H3 shipped, H4 next), `changelog` at release; `e2e/a11y.spec.ts` additions; `docs/how-to-do-devops.md` (QStash, VAPID, sweep); canvas Built boards (channel, direct message, poll, scheduled list, devices; desktop, tablet, phone × light and dark) | FR-68, FR-69, NFR-4 | `account.integration.test.mjs`; Vitest features and roadmap tests; a11y spec | Export and erasure emit the existing `profile.changed` and `membership.removed` notices |

## January list

Refinements deliberately left out so H3 fits the deadline:

- Threads in channels (if the test team asks after using "Move to a discussion").
- Link previews (unfurls) with a server-side fetcher and an allowlist.
- Pinned messages and bookmarks per channel; saving messages to Saved.
- Search filters for messages: in a channel, from a person, has files; "jump to date".
- A digest section for unread direct messages and mentions.
- Starred channels and custom sidebar sections; drag to reorder.
- Scheduled polls, recurring reminders and recurring scheduled messages ("every Monday 09:00").
- Snooze for all notifications ("pause for 2 hours") beyond do not disturb; per-channel push overrides.
- Message drafts synced across devices (today drafts stay per tab via `KeptDraft`).
- Read receipts in direct messages (opt-in), and "seen by" for small groups.
- Channel analytics for managers (active channels, response times).
- Huddles (audio) using WebRTC, if the free tier allows.
- Offline queue for sending while offline, and offline reading behind an explicit setting.
- Rich push actions (reply from the notification, mark read).
- Converting a group message into a private channel.
