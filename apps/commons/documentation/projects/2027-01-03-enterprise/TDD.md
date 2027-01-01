# TDD: Enterprise (Horizon 7)

Status: approved for build 2026-12-31 (decisions taken under the author's delegation). Issues are created per Delivery plan row.

## Context

- [PRD](./PRD.md) and [FRD](./FRD.md), approved for build 2026-12-31. Deadline: H7 is built by 3 January 2027 by about twelve agents in parallel. The design is shaped for that: **row 1 lands every schema change, validator, the capability model wired into the existing permission helpers, guest fail-closed plumbing across every existing membership check, the admin audit writer, `via` attribution, the token core, the sealing and outbound-network helpers, the enterprise sweep with step slots, stub routers with final inputs, cross-row stubs, live kinds and rules, and the marked slot lists in shared files**; rows 2 to 11 each own separate files and can be built at the same time; row 12 closes with export, erasure and the landing pages.
- **Ordering with H6.** H6 is being built in parallel and touches different tables. H7's migration (`20270104_enterprise`) sorts after H6's `20270103_intelligence` (and H5's `20270102_work`), so either horizon's row 1 can merge first on `dev`; the release applies them in order. H6's retrieval and change collection read `WorkspaceMember`; row 1's scan test lists `server/ai/**` and whichever H7 row is open converts any H6 membership reads that land after row 1 (one-line `fullMemberSql` changes), or H6's own rows do when they rebase.
- **Code involved:**
  - `prisma/schema.prisma`: `WorkspaceRole` (`OWNER`, `ADMIN`, `MEMBER`), `Workspace` (`channelCreation`, H5 fields), `WorkspaceMember` (`@@unique([workspaceId, userId])`), `User` (`closedAt`, `erasedAt`), `UserSession` (`signInMethod`), `SignInMethod` (`PASSWORD`, `GOOGLE`, `GITHUB`), `SecurityEvent`, `SecurityEventKind`, `OAuthAccount`, `WorkspaceInvite` (`tokenHash`, `role`, `maxUses`, `expiresAt`), `WorkspaceInviteUse`, `ActivityEvent` (`actorLabel`, `kind`, `subjectType`, `summary`), `ActivityKind`, `ActivitySubjectType`, `Notification`, `NotificationType`, `Decision` (`createdById`, `ownerId`, `status`, `decidedAt`), `Discussion`, `Comment`, `Conversation` (`kind`), `ConversationMember` (FK `(workspaceId, userId)` to `WorkspaceMember`), `Message`, `Page` (`access`, `databaseId`, `archivedAt`), `PageEditor`, `Task`, `Project`, `GitHubConnection`, `Attachment`, `DeletedFile`.
  - Permissions: `server/services/workspace.permissions.ts` (`WORKSPACE_ACTIONS`, `WORKSPACE_PERMISSIONS`, `canPerformWorkspaceAction`, `canManageDecisions`, `canSteward`, `assertCanUpdateMemberRole`, …), `server/services/workspace.access.ts` (`getMembershipRole`, `requireWorkspaceAction` with its denial recorder), `server/services/decision-record.ts` (`requireMutationMember`), `server/observability/security-events.ts` (`recordPermissionDenied`, `recordPermissionEscalationAttempt`).
  - Membership reads to classify (row 1): raw SQL `"WorkspaceMember"` checks in `server/pages/page.access.ts` (`readablePageFilter`), `server/services/search.service.ts`, `search.work.ts`, `home.service.ts`, `channel.service.ts`, `decision-record.ts`, `decision-review.service.ts`, `files/attachment.service.ts`, `pin.service.ts`, `question.service.ts`, `saved-view.service.ts`; about 30 Prisma `workspaceMember.findUnique / findFirst / count` checks across `server/**`; `server/live/token.ts` (`liveChannelsFor`); `server/services/conversation.access.ts` (`requireConversation` reads `workspace.members` itself).
  - Members and invites: `server/services/workspace.service.ts` (`listMembers`, `searchMentionMembers`, `addMember`, `updateMemberRole`, `removeMember` and `leave` with `afterMemberLeft`, `pagesAfterMemberLeft`, `withdrawReviewsForMember`, `clearOwnerForMember`), `server/services/invite.service.ts` (`hashInviteToken`, `create`, `describe`, `join`), `server/services/conversation-membership.ts` (`afterMemberLeft`, `joinDefaultChannels`), `server/pages/page-membership.ts`.
  - Sign-in: `server/middleware/auth.ts` (`resolveAuthenticatedUser`, `persistSession`, `invalidateUserSessions`, bearer tokens are session JWTs today), `server/api/trpc.ts` (`createTRPCContext`, `RequestUser`), `server/services/auth.service.ts` (`startSession`), `server/services/session.service.ts` (`recordSecurityEvent`, `recordSessionStart`, `clientOf`), `server/services/oauth.service.ts` (flows in Redis, `FLOW_TTL_SECONDS`, pending link step, `safePath`), `server/auth/providers.ts` (arctic, `OAUTH_TEST_ISSUER` refused in production), `server/services/two-step.service.ts`, `server/services/totp.ts` (`sealSecret`, AES-256-GCM), `components/auth/LoginForm.tsx`, `ProviderButtons.tsx`, `ProviderContinue.tsx`, route `app/api/auth/callback/[provider]/route.ts`, the stand-in provider `e2e/helpers/oauth-provider.mjs`.
  - Record and feeds: `server/services/activity.service.ts` (`recordActivity`, `ActivityItem`, `activityService.listByWorkspace`), `components/activity/RecentActivity.tsx` (sentences per kind), `server/services/notification.service.ts` (planners, `NotificationEvent`), `notification.preferences.ts` (`ABOUT_YOU`), `server/utils/mentions.ts` (`extractMentions`), `server/services/task-mentions.ts` (`mentionedMemberIds`), `message.notifications.ts` (`planMessageDeliveries`), `server/services/page-notifications/*`.
  - Content services the API and imports reuse: `decision.service.ts` (`create`, `getById`, `listByWorkspace`, `finalize`, `supersede`), `discussion.service.ts`, `comment.service.ts`, `page.service.ts`, `database.service.ts`, `server/pages/doc-store.ts` (`createDocFromJson`, `editPageDoc`), `lib/pages/editor/markdown.ts` (`markdownToPageJson`), `lib/pages/markdown.ts` (`pageToMarkdown`, `pageMarkdownFile`), `lib/pages/csv.ts`, `server/services/page-export.service.ts`, `server/work/work-export.ts`, `task.service.ts`, `adr.service.ts` (zip with `fflate`).
  - Platform: `server/env.ts`, `server/cache/redis.ts`, `server/middleware/rateLimit.ts` (`createRateLimitGuard`, `createRateLimitGuardByKey`, `setRateLimitStore`), `server/observability/sentry.ts` (`captureError`), `server/services/files/storage.ts` (`configuredStorage`, signed URLs), `server/utils/scheduler-auth.ts` (`isScheduler`, `schedulerConfigured`), `server/github/signature.ts` (HMAC pattern), `server/services/email/*` (Resend), `server/services/account.service.ts` (`exportData`, `eraseClosedAccounts`, `eraseAccount`, `FORMER_MEMBER`), routers in `server/api/routers/*.router.ts` with `limited()`, joined in `server/api/root.ts`.
  - Live updates: `packages/validators/src/live.ts` (`LIVE_KINDS`), `server/live/publish.ts` (`emitLive`, `withLiveChanges`, an `AsyncLocalStorage` collector), `server/live/fromActivity.ts`, `server/live/personal.ts` (`emitPersonalChange`), `lib/live/rules.ts` (`LIVE_RULES`).
  - Client: `components/workspace/WorkspaceSettings.tsx` (`WorkspaceSection`), `WorkspaceNavigation.tsx`, `WorkspaceMembersPanel.tsx`, `InviteLinks.tsx`, `components/settings/SettingsPages.tsx`, `settingsIndex.ts`, `YourWorkspaces.tsx`, `SecuritySettings.tsx`, `components/conversation/*` (member dialog, `MessageItem.tsx`), the composer mention suggestion (`@tiptap/extension-mention` in pages; the textarea suggestions in discussions and messages), `components/decision/CreateDecisionForm.tsx` and the record page, task forms in `components/work/*`, `app/(marketing)/features`, `security`, `roadmap`, `changelog`.
- **Facts the design rests on (checked 31 December 2026):**
  - `openid-client` is at 6.9.1 (MIT, depends on `jose`). Its functional API: `discovery(issuerUrl, clientId, clientSecret)` returns a `Configuration`; `randomPKCECodeVerifier()`, `calculatePKCECodeChallenge()`, `randomState()`, `randomNonce()`, `buildAuthorizationUrl(config, params)`, `authorizationCodeGrant(config, currentUrl, { pkceCodeVerifier, expectedState, expectedNonce, idTokenExpected: true })` (validates the ID token's signature, `iss`, `aud`, `exp`, `iat`, `nonce`), `fetchUserInfo(config, accessToken, expectedSubject)`; a custom fetch can be set with `config[customFetch]`, and `allowInsecureRequests(config)` permits http (tests only).
  - `undici` (MIT) offers `Agent({ connect: { lookup } })` and `request()`, so a lookup function can resolve, check every address and hand only checked addresses to the socket (no second resolution).
  - zod 4 (already a dependency at 4.6) provides `z.toJSONSchema`, used to generate the OpenAPI document from endpoint schemas.
  - SCIM 2.0 is RFC 7643 (schemas) and RFC 7644 (protocol). Okta's and Microsoft Entra ID's provisioning clients use `GET /Users?filter=userName eq "…"`, `POST /Users`, `PATCH /Users/{id}` with `Operations` (`replace` of `active`), and `PUT`.
  - Notion's "Export → Markdown & CSV" produces a zip (large workspaces: a zip of zips `Export-<uuid>-Part-N.zip`) whose files are named `<Title> <32 hex>.md`, child pages in a folder with the same name, databases as `<Name> <32 hex>.csv` plus `<Name> <32 hex>_all.csv` and a folder of row pages.
  - Vercel Functions accept request and response bodies up to 4.5 MB; imports are sent in batches under 1 MB and exports are downloaded from R2.
  - `fflate` (already a dependency) unzips and zips in the browser and in Node.
  - Node's `dns/promises` `resolveTxt` and `lookup` work in Vercel Functions.
  - Live notices carry ids, never content; every activity event becomes a live notice automatically; other changes call `emitLive`.

## Design overview

H7 adds structure and governance around the existing record without changing how content works:

- **Membership core** (`server/enterprise/membership.ts`, row 1): `getMembershipRole` returns `null` for guests, so every existing caller treats a guest as a non-member; `fullMemberWhere` / `fullMemberSql` replace raw membership reads; the guest-aware places call `guestAccess(...)` helpers whose bodies row 4 fills.
- **Capabilities** (`server/enterprise/capabilities.ts`, row 1, complete): `requireWorkspaceAction` maps capability-backed actions to `requireCapability`, which evaluates role, policy and grants (cached), so every existing call site applies the policy with no change. With no policy rows the result is today's matrix.
- **Attribution** (`server/enterprise/actor-context.ts`, `audit.ts`, row 1, complete): an `AsyncLocalStorage` carries `via` (API, SCIM, IMPORT, AUTOMATION, SYSTEM) to `recordActivity`; `recordAudit` writes admin events in the caller's transaction.
- **Secrets and network** (`seal.ts`, `tokens.ts`, `net.ts`, row 1, complete): sealing, token minting and verification, and outbound requests that refuse internal addresses.
- **Features** each own a service folder, a router, routes and components: teams (row 2), permissions UI (row 3), guests (row 4), audit log (row 5), API (row 6), webhooks (row 7), imports (row 8), SSO (row 9), SCIM (row 10), data controls (row 11).
- **Background work** runs in one enterprise sweep (row 1 route and workflow; each feature row fills its step).
- **Commons' edge:** authority recorded on every finalize, team-scoped decision rights, guests attributable and fail-closed, one audit timeline with "via", API writes always a person, content-free webhooks, retention that never deletes the record.

### Why guests are a role, not a separate table

| Option | Fit | Verdict |
| --- | --- | --- |
| **`WorkspaceRole.GUEST` with `getMembershipRole` returning null for guests and explicit guest-aware places** | Foreign keys from `ConversationMember`, reactions, dissent and attribution keep working; erasure and labels work as for anyone; every existing check fails closed through one function; raw SQL reads are classified once with a CI scan | **Chosen** |
| A separate `WorkspaceGuest` table | Fails closed too, but conversation membership, reactions and dissent need a `WorkspaceMember` row (FKs), so every guest feature would duplicate tables | Rejected |
| A GUEST role checked at each call site | About 145 call sites would each need a guest rule; any one missed would fail open | Rejected |

### Why capabilities inside `requireWorkspaceAction`

| Option | Fit | Verdict |
| --- | --- | --- |
| **Capability-backed actions resolved inside the existing helper, with a policy and grants** | Every existing call site applies the policy; defaults equal today; one cache | **Chosen** |
| Custom roles (named role with a permission set) | Hard to explain to a 30-person team; migration of every role check | Rejected for H7 |
| Per-resource ACLs everywhere | Large change to every query | Rejected; per-item access exists only for guests and private pages |

### Why OIDC through `openid-client`

| Option | Fit | Verdict |
| --- | --- | --- |
| **OIDC with `openid-client` (discovery, PKCE, ID token validation)** | Maintained, MIT, standards-complete; every major IdP speaks OIDC | **Chosen** |
| SAML with `@node-saml/node-saml` | XML signature handling is a frequent source of vulnerabilities; certificates and metadata add setup; covered by OIDC for the same IdPs | January list |
| A broker (WorkOS, Auth0, Clerk) | Paid beyond small free tiers; another vendor in the sign-in path | Rejected |
| Extend `arctic` (used for Google and GitHub) | No discovery or ID token validation for arbitrary issuers | Rejected |

## Data model

One additive migration, `20270104_enterprise`:

```prisma
// Existing enums gain values.
// WorkspaceRole: GUEST.
// SignInMethod: SSO.
// SecurityEventKind: SSO_LINKED.
// NotificationType: TEAM_ADDED, GUEST_EXPIRING, WEBHOOK_DISABLED, EXPORT_READY, IMPORT_FINISHED.
// ActivityKind: TEAM_CREATED, TEAM_UPDATED, TEAM_ARCHIVED, TEAM_RESTORED, TEAM_MEMBERS_CHANGED, IMPORT_COMPLETED, IMPORT_UNDONE.
// ActivitySubjectType: TEAM, IMPORT.

enum Capability {
  CREATE_DISCUSSION PROPOSE_DECISION FINALIZE_DECISION CREATE_CHANNEL CREATE_PAGE INVITE_MEMBERS
  INVITE_GUESTS MANAGE_TEAMS USE_API VIEW_AUDIT_LOG MANAGE_INTEGRATIONS IMPORT_DATA EXPORT_WORKSPACE
}
enum CapabilityRole { MEMBER ADMIN OWNER NOBODY }
enum GrantScope { ALL TEAM_OWN }
enum GuestGrantKind { CHANNEL PAGE DECISION }
enum GuestAccess { READ COMMENT PARTICIPATE }   // channel: PARTICIPATE; page: READ | COMMENT; decision: PARTICIPATE
enum ActionVia { APP API SCIM IMPORT AUTOMATION SYSTEM }
enum AuditActorType { USER API_TOKEN SCIM SYSTEM }
enum AuditArea { ACCESS INTEGRATIONS SECURITY DATA }
enum AuditAction {
  POLICY_CHANGED CAPABILITY_GRANTED CAPABILITY_REVOKED INVITE_CREATED INVITE_REVOKED
  GUEST_INVITED GUEST_GRANT_ADDED GUEST_GRANT_REMOVED GUEST_EXTENDED GUEST_PROMOTED GUEST_REMOVED
  API_TOKEN_CREATED API_TOKEN_REVOKED WEBHOOK_CREATED WEBHOOK_UPDATED WEBHOOK_DELETED WEBHOOK_SECRET_ROTATED WEBHOOK_DISABLED
  IMPORT_STARTED IMPORT_UNDONE
  DOMAIN_ADDED DOMAIN_VERIFIED DOMAIN_REMOVED SSO_CONFIGURED SSO_TESTED SSO_ENABLED SSO_DISABLED SSO_ENFORCED
  SSO_SIGN_IN SSO_SIGN_IN_FAILED SCIM_TOKEN_CREATED SCIM_TOKEN_REVOKED
  SCIM_USER_CREATED SCIM_USER_UPDATED SCIM_USER_DEACTIVATED SCIM_USER_REACTIVATED
  RETENTION_CHANGED RETENTION_RUN WORKSPACE_EXPORTED AUDIT_EXPORTED
}
enum ApiTokenKind { PERSONAL WORKSPACE SCIM }
enum WebhookDeliveryStatus { PENDING DELIVERED FAILED }
enum ImportKind { MARKDOWN CSV_DATABASE CSV_TASKS NOTION }
enum ImportStatus { RUNNING COMPLETED CANCELLED UNDONE }
enum ExportKind { WORKSPACE AUDIT }
enum ExportStatus { QUEUED BUILDING READY FAILED EXPIRED }

model Workspace {
  // ...existing fields
  messageRetentionDays Int?        // null: forever; 30 | 90 | 365 | 730 (FR-70)
  retentionStartsAt    DateTime?   // 7 days after a shortening change
  retentionRunAt       DateTime?   // last daily run
  auditRetentionDays   Int         @default(365)   // 365 | 730 (FR-73)
  ssoEnabled           Boolean     @default(false)
  ssoRequired          Boolean     @default(false)
  teams Team[]  capabilityPolicies CapabilityPolicy[]  capabilityGrants CapabilityGrant[]  guestGrants GuestGrant[]
  auditEvents AuditEvent[]  apiTokens ApiToken[]  webhookEndpoints WebhookEndpoint[]  importJobs ImportJob[]
  domains WorkspaceDomain[]  ssoConnection SsoConnection?  scimIdentities ScimIdentity[]  exports WorkspaceExport[]
}

model WorkspaceMember {
  // ...existing fields
  guestExpiresAt        DateTime?   // GUEST only (FR-25)
  guestInvitedById      String?
  guestExpiryNotifiedAt DateTime?
  teamMemberships TeamMember[]  guestGrants GuestGrant[]
}

model User {
  // ...existing fields
  managedByWorkspaceId String?      // set when SSO or SCIM created the account; SetNull on workspace delete
  apiTokens ApiToken[] @relation("ApiTokenOwner")  ssoIdentities SsoIdentity[]  scimIdentities ScimIdentity[]
}

model UserSession {
  // ...existing fields (signInMethod gains SSO)
  ssoWorkspaceId String?            // the workspace whose SSO signed this session in (FR-68)
}

model ActivityEvent {
  // ...existing fields
  via      ActionVia?               // null on rows written before H7 (read as APP)
  viaRef   String?                  // token id, import id or automation id
  viaLabel String?                  // token name, "Notion import", rule name
}

model Decision      { /* ... */ teamId String?  finalizedAuthority String?  createdVia ActionVia? }
model Discussion    { /* ... */ createdVia ActionVia? }
model Comment       { /* ... */ createdVia ActionVia? }
model Task          { /* ... */ teamId String?  importJobId String? }
model Page          { /* ... */ importJobId String? }
model ConversationMember { /* ... */ viaTeamId String? }   // joined only through this team (FR-11)
model WorkspaceInvite {
  // ...existing fields (role may be GUEST)
  email          String?          // guest invites sent by email
  guestGrants    Json?            // [{ kind, targetId, access }] applied on join (FR-21)
  guestExpiresAt DateTime?
}

model Team {
  id             String    @id @default(cuid())
  workspaceId    String
  name           String
  handle         String    // lower-case
  description    String?
  archivedAt     DateTime?
  createdById    String?
  createdByLabel String
  createdAt      DateTime  @default(now())
  updatedAt      DateTime  @updatedAt
  workspace      Workspace @relation(fields: [workspaceId], references: [id], onDelete: Cascade)
  members        TeamMember[]
  conversations  ConversationTeam[]
  grants         CapabilityGrant[]
  @@unique([workspaceId, handle])
  @@unique([workspaceId, id])
  @@index([workspaceId, archivedAt])
}

model TeamMember {
  teamId      String
  workspaceId String
  userId      String
  isLead      Boolean  @default(false)
  addedById   String?
  createdAt   DateTime @default(now())
  team        Team            @relation(fields: [workspaceId, teamId], references: [workspaceId, id], onDelete: Cascade)
  membership  WorkspaceMember @relation(fields: [workspaceId, userId], references: [workspaceId, userId], onDelete: Cascade)
  @@id([teamId, userId])
  @@index([workspaceId, userId])
}

model ConversationTeam {
  conversationId String
  teamId         String
  workspaceId    String
  addedById      String?
  createdAt      DateTime @default(now())
  team           Team     @relation(fields: [workspaceId, teamId], references: [workspaceId, id], onDelete: Cascade)
  // conversation relation by (workspaceId, conversationId), cascade
  @@id([conversationId, teamId])
  @@index([teamId])
}

model CapabilityPolicy {
  workspaceId String
  capability  Capability
  lowestRole  CapabilityRole
  updatedById String?
  updatedAt   DateTime   @updatedAt
  workspace   Workspace  @relation(fields: [workspaceId], references: [id], onDelete: Cascade)
  @@id([workspaceId, capability])
}

model CapabilityGrant {
  id          String     @id @default(cuid())
  workspaceId String
  capability  Capability
  teamId      String?
  userId      String?
  scope       GrantScope @default(ALL)
  createdById String?
  createdAt   DateTime   @default(now())
  workspace   Workspace  @relation(fields: [workspaceId], references: [id], onDelete: Cascade)
  team        Team?      @relation(fields: [teamId], references: [id], onDelete: Cascade)
  // userId → WorkspaceMember (workspaceId, userId), cascade
  @@index([workspaceId, capability])
}

model GuestGrant {
  id             String         @id @default(cuid())
  workspaceId    String
  userId         String
  kind           GuestGrantKind
  conversationId String?
  pageId         String?
  decisionId     String?
  access         GuestAccess
  grantedById    String?
  createdAt      DateTime       @default(now())
  membership     WorkspaceMember @relation(fields: [workspaceId, userId], references: [workspaceId, userId], onDelete: Cascade)
  // conversation, page and decision relations, cascade
  @@unique([userId, conversationId])
  @@unique([userId, pageId])
  @@unique([userId, decisionId])
  @@index([workspaceId, userId])
}

model AuditEvent {
  id          String         @id @default(cuid())
  workspaceId String
  actorType   AuditActorType
  actorUserId String?
  actorLabel  String
  actorRole   WorkspaceRole?
  via         ActionVia      @default(APP)
  viaRef      String?
  viaLabel    String?
  area        AuditArea
  action      AuditAction
  targetType  String         // "TEAM" | "MEMBER" | "TOKEN" | "WEBHOOK" | "DOMAIN" | "SSO" | "IMPORT" | "EXPORT" | "WORKSPACE" | …
  targetId    String?
  targetLabel String?
  details     Json?          // changed values; never secrets or bodies
  ip          String?
  device      String?
  createdAt   DateTime       @default(now())
  workspace   Workspace      @relation(fields: [workspaceId], references: [id], onDelete: Cascade)
  actor       User?          @relation("AuditActor", fields: [actorUserId], references: [id], onDelete: SetNull)
  @@index([workspaceId, createdAt(sort: Desc), id(sort: Desc)])
  @@index([workspaceId, action, createdAt(sort: Desc)])
  @@index([workspaceId, actorUserId, createdAt(sort: Desc)])
  @@index([createdAt])
}

model ApiToken {
  id             String       @id          // 12 url-safe characters, the public part of the token
  kind           ApiTokenKind
  name           String
  userId         String?      // PERSONAL
  workspaceId    String?      // WORKSPACE, SCIM
  allWorkspaces  Boolean      @default(false)
  workspaceIds   String[]     @default([]) // PERSONAL, chosen workspaces
  scopes         String[]
  secretHash     String       // sha256 hex of the 32-byte secret
  lastFour       String
  expiresAt      DateTime?
  lastUsedAt     DateTime?
  revokedAt      DateTime?
  revokedById    String?
  createdById    String?
  createdByLabel String
  createdAt      DateTime     @default(now())
  user           User?        @relation("ApiTokenOwner", fields: [userId], references: [id], onDelete: Cascade)
  workspace      Workspace?   @relation(fields: [workspaceId], references: [id], onDelete: Cascade)
  blocks         ApiTokenBlock[]
  @@index([userId, revokedAt])
  @@index([workspaceId, kind, revokedAt])
}

// An admin revoked a member's personal token for one workspace (FR-33).
model ApiTokenBlock {
  tokenId     String
  workspaceId String
  blockedById String?
  createdAt   DateTime @default(now())
  token       ApiToken @relation(fields: [tokenId], references: [id], onDelete: Cascade)
  @@id([tokenId, workspaceId])
}

model WebhookEndpoint {
  id                   String    @id @default(cuid())
  workspaceId          String
  url                  String
  description          String?
  events               String[]  @default([])   // empty: all
  secretSealed         String
  previousSecretSealed String?
  previousSecretUntil  DateTime?
  enabled              Boolean   @default(true)
  disabledAt           DateTime?
  disabledReason       String?   // "failing" | "manual"
  failingSince         DateTime?
  consecutiveFailures  Int       @default(0)
  createdById          String?
  createdByLabel       String
  createdAt            DateTime  @default(now())
  updatedAt            DateTime  @updatedAt
  workspace            Workspace @relation(fields: [workspaceId], references: [id], onDelete: Cascade)
  deliveries           WebhookDelivery[]
  @@index([workspaceId, enabled])
}

model WebhookEvent {
  id              String   @id                 // "evt_" + 24 url-safe characters (Commons-Delivery)
  workspaceId     String
  type            String
  payload         Json
  activityEventId String?
  createdAt       DateTime @default(now())
  deliveries      WebhookDelivery[]
  @@index([workspaceId, createdAt])
}

model WebhookDelivery {
  id             String                @id @default(cuid())
  endpointId     String
  eventId        String
  status         WebhookDeliveryStatus @default(PENDING)
  attempts       Int                   @default(0)
  nextAttemptAt  DateTime?
  lastStatusCode Int?
  lastDurationMs Int?
  lastError      String?               // a code: "timeout" | "refused_address" | "redirect" | "tls" | "network" | "http"
  lastResponse   Json?                 // { headers, body: first 512 characters }
  deliveredAt    DateTime?
  createdAt      DateTime              @default(now())
  endpoint       WebhookEndpoint       @relation(fields: [endpointId], references: [id], onDelete: Cascade)
  event          WebhookEvent          @relation(fields: [eventId], references: [id], onDelete: Cascade)
  @@index([status, nextAttemptAt])
  @@index([endpointId, createdAt(sort: Desc)])
}

model ImportJob {
  id             String       @id @default(cuid())
  workspaceId    String
  kind           ImportKind
  name           String       // file name
  status         ImportStatus @default(RUNNING)
  parentPageId   String?
  expected       Json         // { pages, databases, rows, tasks }
  created        Json         @default("{}")
  warnings       Json         @default("[]")
  lastBatch      Int          @default(0)
  createdById    String?
  createdByLabel String
  createdAt      DateTime     @default(now())
  completedAt    DateTime?
  undoneAt       DateTime?
  workspace      Workspace    @relation(fields: [workspaceId], references: [id], onDelete: Cascade)
  items          ImportItem[]
  @@index([workspaceId, createdAt(sort: Desc)])
}

// Source path → created item, for idempotent batches, link rewriting and undo; pruned 8 days after completion.
model ImportItem {
  jobId     String
  sourceKey String     // normalized path inside the upload, or "row:<n>"
  kind      String     // "page" | "database" | "row" | "task"
  refId     String
  createdAt DateTime   @default(now())
  job       ImportJob  @relation(fields: [jobId], references: [id], onDelete: Cascade)
  @@id([jobId, sourceKey])
}

model WorkspaceDomain {
  id            String    @id @default(cuid())
  workspaceId   String
  domain        String    // lower-case, IDNA ASCII
  token         String
  verifiedAt    DateTime?
  lastCheckedAt DateTime?
  checkUntil    DateTime
  createdAt     DateTime  @default(now())
  workspace     Workspace @relation(fields: [workspaceId], references: [id], onDelete: Cascade)
  @@unique([workspaceId, domain])
  @@index([domain])
}

model SsoConnection {
  workspaceId        String    @id
  issuer             String
  clientId           String
  clientSecretSealed String
  jitEnabled         Boolean   @default(true)
  testedAt           DateTime?
  testedById         String?
  testedEmail        String?
  configuredById     String?
  configuredAt       DateTime  @default(now())
  updatedAt          DateTime  @updatedAt
  workspace          Workspace @relation(fields: [workspaceId], references: [id], onDelete: Cascade)
}

model SsoIdentity {
  id           String    @id @default(cuid())
  workspaceId  String
  userId       String
  issuer       String
  subject      String
  email        String
  createdAt    DateTime  @default(now())
  lastSignInAt DateTime?
  user         User      @relation(fields: [userId], references: [id], onDelete: Cascade)
  @@unique([issuer, subject])
  @@unique([workspaceId, userId])
}

model ScimIdentity {
  id          String    @id @default(cuid())   // the SCIM resource id
  workspaceId String
  userId      String
  externalId  String?
  userName    String    // the email, lower-case
  givenName   String?
  familyName  String?
  displayName String?
  active      Boolean   @default(true)
  createdAt   DateTime  @default(now())
  updatedAt   DateTime  @updatedAt
  workspace   Workspace @relation(fields: [workspaceId], references: [id], onDelete: Cascade)
  user        User      @relation(fields: [userId], references: [id], onDelete: Cascade)
  @@unique([workspaceId, userId])
  @@unique([workspaceId, externalId])
  @@unique([workspaceId, userName])
}

model WorkspaceExport {
  id               String       @id @default(cuid())
  workspaceId      String
  kind             ExportKind
  status           ExportStatus @default(QUEUED)
  filters          Json?        // audit exports
  requestedById    String?
  requestedByLabel String
  storageKey       String?
  sizeBytes        Int?
  error            String?
  expiresAt        DateTime?
  createdAt        DateTime     @default(now())
  completedAt      DateTime?
  workspace        Workspace    @relation(fields: [workspaceId], references: [id], onDelete: Cascade)
  @@index([workspaceId, createdAt(sort: Desc)])
  @@index([status])
}
```

Hand-written SQL in the migration:

- **Enum values** are added with `ALTER TYPE … ADD VALUE` in their own statements before any use (Postgres requires the commit before use; the migration keeps them in a first block, as H2 to H5 did).
- **CHECKs:** `Team`: `char_length("name") BETWEEN 1 AND 60`, `"handle" ~ '^[a-z0-9_-]{2,30}$'`. `CapabilityGrant`: exactly one of `teamId`, `userId`; `"scope" = 'ALL' OR ("capability" = 'FINALIZE_DECISION' AND "teamId" IS NOT NULL)`. `GuestGrant`: exactly one target, matching `kind`; access allowed per kind. `WorkspaceMember`: `"guestExpiresAt" IS NULL OR "role" = 'GUEST'`. `Workspace`: `"messageRetentionDays" IS NULL OR "messageRetentionDays" IN (30, 90, 365, 730)`, `"auditRetentionDays" IN (365, 730)`, `NOT "ssoRequired" OR "ssoEnabled"`. `ApiToken`: `PERSONAL` has `userId` and no `workspaceId`; `WORKSPACE` and `SCIM` have `workspaceId`. `ImportItem` none. `WorkspaceDomain`: `"domain" ~ '^[a-z0-9.-]+\.[a-z]{2,}$'`.
- **Partial unique indexes:** `WorkspaceDomain ("domain") WHERE "verifiedAt" IS NOT NULL` (a domain is verified by one workspace at most); `CapabilityGrant ("workspaceId", "capability", "teamId", "scope") WHERE "teamId" IS NOT NULL` and `("workspaceId", "capability", "userId") WHERE "userId" IS NOT NULL`.
- **Foreign keys** Prisma cannot express on composite keys are written by hand: `TeamMember`, `GuestGrant`, `CapabilityGrant.userId` and `ConversationTeam` to their `(workspaceId, …)` parents with `ON DELETE CASCADE`; `Decision.teamId` and `Task.teamId` to `Team (id)` `ON DELETE SET NULL` (teams are archived, not deleted, but workspace deletion cascades).
- **Indexes:** the Prisma ones above, plus `Decision ("workspaceId", "teamId")`, `Task ("workspaceId", "teamId")`, `Page ("importJobId") WHERE "importJobId" IS NOT NULL`, `Task ("importJobId") WHERE "importJobId" IS NOT NULL`, `ConversationMember ("viaTeamId") WHERE "viaTeamId" IS NOT NULL`, `ActivityEvent ("workspaceId", "actorUserId", "createdAt" DESC)` (audit filters by person), `Message ("conversationId", "createdAt")` already exists (retention scans by conversation and time).
- **No backfill.** No policy rows (defaults apply), no teams, no guests; `ActivityEvent.via` stays null on old rows and reads as `APP`.

## Foundation (row 1, complete, not stubs)

- **Membership** `server/enterprise/membership.ts`:
  - `getMembershipRole(workspaceId, userId)` in `workspace.access.ts` keeps its signature and returns `null` when the role is `GUEST` (the single change that makes every existing caller fail closed). `getAccessRole(db, workspaceId, userId)` returns `{ role, guest: boolean } | null` for guest-aware code only.
  - `fullMemberWhere(workspaceId?, userId?)` (`{ role: { not: "GUEST" } }` plus keys) and `fullMemberSql(userId, workspaceColumn)` (`EXISTS (SELECT 1 FROM "WorkspaceMember" wm WHERE wm."workspaceId" = <col> AND wm."userId" = $userId AND wm."role" <> 'GUEST')`).
  - Row 1 converts every raw SQL check in the files listed under Code involved and every direct Prisma membership read to these helpers, keeps `requireMutationMember` failing for guests, and excludes guests from `listMembers` (a `guests` flag returns them separately for row 4), `searchMentionMembers`, `homeService`, notification planners that select by membership, and `listForUser` (which returns guest workspaces with `guest: true` for the switcher).
  - Guest-aware hooks with final signatures (row 1 stubs, row 4 fills): `guestConversationAccess(db, userId, conversationId)` (used in `requireConversation`: a guest is a participant only through a `GuestGrant`; the `PUBLIC_CHANNEL` read path is closed to guests), `guestPageGrantSql(userId, alias)` (OR-ed into `readablePageFilter` and `readablePageWhere`; stub `FALSE`), `guestPageAccess(db, userId, pageId)` (in `requirePage`, modes `read` and `comment` only), `guestDecisionAccess(db, userId, decisionId)` (in `decisionService.getById` and the dissent and reaction services).
  - **Scan test** `server/enterprise/membership.scan.test.mjs`: reads `server/**/*.ts` (excluding tests and generated code) and fails on any `"WorkspaceMember"` in SQL or `workspaceMember.` Prisma access outside `server/enterprise/membership.ts`, `workspace.access.ts`, `workspace.service.ts` (writes) and an allowlist where each line carries a `// membership: full` or `// membership: guest-aware` comment.
- **Capabilities** `lib/enterprise/capabilities.ts` (shared with the client) and `server/enterprise/capabilities.ts`:
  - `CAPABILITIES`: the FRD Capability table as data (`key`, `label`, `description`, `defaultLowest`, `allowedLowest`, `grants: "teams+people" | "people" | "none"`, `teamScope?: true`).
  - `ACTION_CAPABILITY`: `CREATE_DISCUSSION → CREATE_DISCUSSION`, `CREATE_DECISION → PROPOSE_DECISION`, `ADD_MEMBER → INVITE_MEMBERS`; `requireWorkspaceAction` checks these through `requireCapability` and the rest through the role matrix as today. `WORKSPACE_ACTIONS` gains the remaining capabilities as actions (`FINALIZE_DECISION`, `CREATE_PAGE`, `INVITE_GUESTS`, `MANAGE_TEAMS`, `USE_API`, `VIEW_AUDIT_LOG`, `MANAGE_INTEGRATIONS`, `IMPORT_DATA`, `EXPORT_WORKSPACE`) and `MANAGE_SECURITY` (owner only: policy, domains, SSO, SCIM, retention); `WORKSPACE_PERMISSIONS.GUEST = []`.
  - `effectiveCapabilities(workspaceId, userId)` → `{ role, caps: Partial<Record<Capability, Authority[]>> }` from the membership, `CapabilityPolicy` rows (defaults otherwise), `CapabilityGrant` rows for the person and their active teams; cached in Redis as `caps:<workspaceId>:<version>:<userId>` for 60 seconds, where `<version>` is `caps:v:<workspaceId>` (INCR on any policy, grant, team membership, team archive or role change, after commit). Without Redis it computes each time.
  - `requireCapability(workspaceId, userId, capability, requestId, { decisionTeamId? })` → `Authority` (`role:<ROLE>`, `grant:team:<id>`, `grant:person`), choosing role over person grant over team grant; `TEAM_OWN` grants apply only when `decisionTeamId` equals the grant's team; denials go through the existing recorder.
  - Enforcement wiring (complete, defaults unchanged): `decisionService.finalize` and `supersede` replace `canManageDecisions(role)` with `requireCapability(FINALIZE_DECISION, { decisionTeamId })` and store `finalizedAuthority`; the H3 and H4 promote paths and the create path go through `PROPOSE_DECISION`; `channel.service` maps `CREATE_CHANNEL` to the existing `channelCreation` column (no policy row for it); `page.service` and `database.service` create paths check `CREATE_PAGE`; `invite.service` uses `INVITE_MEMBERS` (via `ADD_MEMBER`); `github.service` connect and settings check `MANAGE_INTEGRATIONS`.
  - `permissions.mine` ({ workspaceId } → capability set with reasons; **complete in row 1**) for the client's show and hide logic (`useCapabilities` hook).
- **Attribution** `server/enterprise/actor-context.ts`: `runWithVia({ via, viaRef?, viaLabel? }, work)` (an `AsyncLocalStorage`, nested calls keep the outer value) and `currentVia()`; `recordActivity` writes `via`, `viaRef`, `viaLabel` from it; `decisionService.create`, `discussionService.create` and `commentService.create` store `createdVia`. H5's automation runner wraps its actions in `runWithVia({ via: "AUTOMATION", viaRef: rule.id, viaLabel: rule.name })` (one line).
- **Audit writer** `server/enterprise/audit.ts`: `recordAudit(tx, { workspaceId, actor: { type, userId?, label?, role? } | "system", action, target: { type, id?, label? }, details?, client? })` resolves the actor's label and role when missing, takes `via` from the context, the area from `AUDIT_AREA[action]` and IP and device from the request client (`clientOf`), strips any key named like a secret (`secret`, `token`, `password`, `code`) from `details`, writes the row, and emits `audit.appended` (w) after commit. `lib/enterprise/audit-labels.ts`: a sentence per admin action and per activity kind (activity sentences reuse `RecentActivity`'s builders).
- **Sealing** `server/enterprise/seal.ts`: `seal(plain, purpose)` and `unseal(sealed, purpose)` (AES-256-GCM, random 12-byte IV, `v1:` prefix; the key is `SECRETS_ENCRYPTION_KEY` through HKDF with the purpose, or HKDF over `JWT_SECRET` with the label `commons-secrets-v1:<purpose>` when unset); `totp.ts` keeps its own `sealSecret` (no migration of existing secrets).
- **Tokens** `server/enterprise/tokens.ts`: `mintToken(kind)` → `{ id, secret, display: "cmns_<pat|ws|scim>_<id>_<secret>", secretHash, lastFour }` (id 12 and secret 43 url-safe characters from 9 and 32 random bytes); `parseToken(raw)`; `verifyToken(db, raw, expectedKinds)` (format, lookup by id, `timingSafeEqual` on hashes, not revoked, not expired) → the row or a reason; `touchToken(id)` (updates `lastUsedAt` at most once a minute through a Redis guard).
- **Outbound network** `server/enterprise/net.ts`: `isBlockedAddress(ip)` (IPv4: 0/8, 10/8, 100.64/10, 127/8, 169.254/16, 172.16/12, 192.0.0/24, 192.168/16, 198.18/15, 224/4, 240/4; IPv6: ::, ::1, fc00::/7, fe80::/10, ff00::/8, IPv4-mapped forms of the above; plus the metadata names), `checkPublicUrl(url, { allowHttpTest })` (scheme, credentials, ports), `safeAgent()` (an `undici` `Agent` whose `connect.lookup` resolves with `dns.lookup(all: true)`, refuses when any address is blocked, and returns a checked address), `safeRequest(url, init, { timeoutMs, maxBytes })` and `setResolverForTests(fn)`. The test receiver and the stand-in issuer (`OAUTH_TEST_ISSUER`) are the only http hosts allowed, and only outside production.
- **Enterprise sweep** `server/enterprise/sweep.ts` `runEnterpriseSweep(now, deadline)` runs steps in order with a shared time budget and returns `{ done }`; steps are a marked slot list (webhook retries (row 7), domain checks (row 9), guest expiry (row 4), retention (row 11), exports (row 11), import clean-up (row 8), pruning (row 1: admin events past retention, webhook events and deliveries past 30 days, import items past 8 days, expired exports' rows)). Route `app/api/enterprise/sweep/route.ts` (scheduler secret, 45-second budget, `withLiveChanges`), workflow `.github/workflows/enterprise-sweep.yml` (every 10 minutes, the same loop and notices as `work-sweep.yml`, `DIGEST_RUN_SECRET`).
- **Limits** `lib/enterprise/limits.ts`: every number in the FRD (team sizes, grants, guests, tokens, endpoints, retries schedule `[0, 60_000, 600_000, 3_600_000, 14_400_000, 43_200_000]`, webhook timeouts and sizes, import limits, rate limits per route, SCIM page size, export caps and lifetimes, retention values).
- **Env** `server/env.ts`: `SECRETS_ENCRYPTION_KEY` (optional, at least 32 characters). Nothing else is new: SSO configuration lives in the database; the sweep uses `DIGEST_RUN_SECRET`; exports use the existing R2 variables; guest emails use the existing Resend variables.

## APIs

All tRPC procedures are `protectedProcedure` behind `limited(routeKey, n)` (NFR-9 budgets) and `execute(...)`, inputs from `@repo/validators/enterprise`. Row 1 registers every router in `root.ts` with its final inputs; each procedure throws `SERVICE_UNAVAILABLE` until its row fills it (the H2 to H6 pattern), except where marked **complete in row 1**.

| Router (file) | Procedures | Row |
| --- | --- | --- |
| `permissions` (`permissions.router.ts`) | `mine` ({ workspaceId }; **complete in row 1**), `matrix` ({ workspaceId } → capabilities with lowest roles, defaults, grants), `setLowestRole` ({ workspaceId, capability, lowestRole }), `addGrant` ({ workspaceId, capability, target: { teamId } \| { userId }, scope? }), `removeGrant` ({ grantId }), `explain` ({ workspaceId, userId } → capability set with reasons) | 1, 3 |
| `team` (`team.router.ts`) | `list` ({ workspaceId, archived? }), `get` ({ workspaceId, handle }), `create`, `update`, `setArchived`, `addMembers` ({ teamId, userIds, lead? }), `removeMember`, `setLead`, `mentionable` ({ workspaceId, query } → teams for the composer), `addToChannel` ({ teamId, conversationId }), `removeFromChannel`, `owned` ({ teamId, kind: "decisions" \| "tasks", status?, cursor? }) | 2 |
| `guest` (`guest.router.ts`) | `list` ({ workspaceId }), `invite` ({ workspaceId, emailOrUsername, grants: [{ kind, targetId, access }], expiresAt?, note? }), `addGrant`, `removeGrant`, `setExpiry` ({ workspaceId, userId, expiresAt \| null }), `promote`, `remove`, `sharedWithMe` ({ workspaceId }), `grantTargets` ({ workspaceId, query } → channels, pages, decisions the inviter can read) | 4 |
| `audit` (`audit.router.ts`) | `list` ({ workspaceId, filters, cursor? }), `filterOptions` ({ workspaceId } → people, teams, actions per area), `export` (mutation: { workspaceId, filters, format: "csv" \| "jsonl" } → `{ download }` for up to 10,000 rows or `{ exportId }`) | 5 |
| `apiToken` (`api-token.router.ts`) | `listMine`, `createPersonal` ({ name, workspaceIds \| "all", scopes, expiresInDays }), `revokeMine` ({ tokenId }), `listWorkspace` ({ workspaceId } → workspace tokens and members' personal tokens reaching it), `createWorkspace` ({ workspaceId, name, scopes, expiresInDays }), `revokeWorkspace` ({ workspaceId, tokenId }) | 6 |
| `webhook` (`webhook.router.ts`) | `list` ({ workspaceId }), `get` ({ endpointId }), `create` ({ workspaceId, url, description?, events }), `update`, `setEnabled`, `rotateSecret`, `remove`, `test` ({ endpointId }), `deliveries` ({ endpointId, cursor? }), `delivery` ({ deliveryId }), `redeliver` ({ deliveryId }), `catalog` (event types with descriptions) | 7 |
| `importer` (`importer.router.ts`) | `list` ({ workspaceId }), `start` ({ workspaceId, kind, name, parentPageId?, expected }), `addBatch` ({ jobId, batch: number, items: ImportItemInput[] } → created refs), `finish` ({ jobId, warnings }), `cancel`, `undo` ({ jobId }), `get` ({ jobId }) | 8 |
| `sso` (`sso.router.ts`) | `get` ({ workspaceId } → domains, connection without secret, test state, enabled, required, affected member count), `addDomain`, `checkDomain`, `removeDomain`, `saveConnection` ({ workspaceId, issuer, clientId, clientSecret?, jitEnabled }), `removeConnection`, `startTest` ({ workspaceId } → redirect URL), `setEnabled`, `setRequired`, `lookup` (public procedure: { email } → `{ sso: boolean }`, rate limited per IP and email) | 9 |
| `scim` (`scim.router.ts`) | `get` ({ workspaceId } → base URL, requirements met, tokens), `createToken` ({ workspaceId, name }), `revokeToken` ({ workspaceId, tokenId }) | 10 |
| `dataControls` (`data-controls.router.ts`) | `get` ({ workspaceId } → retention, pending start, audit retention, exports, storage configured), `setMessageRetention` ({ workspaceId, days \| null }), `setAuditRetention` ({ workspaceId, days }), `startExport` ({ workspaceId }), `exports` ({ workspaceId }), `download` ({ exportId } → signed URL) | 11 |
| `decision`, `task` (existing) | `create`, `edit`, `updateDetails` accept `teamId?` (row 1 validators and services); `listByWorkspace` and task lists accept `teamId?` filters | 1 |
| `workspace` (existing) | `listMembers` returns `guest` flags and excludes guests unless `{ guests: true }`; `listForUser` returns `guest: true` per guest workspace | 1 |

HTTP routes (Node runtime, `force-dynamic`):

| Route | Purpose | Row |
| --- | --- | --- |
| `app/api/v1/[...path]/route.ts` | REST API v1 (FR-35 to FR-39) through `server/rest/router.ts` | 6 |
| `app/api/v1/openapi.json/route.ts` | OpenAPI 3.1 document (FR-40) | 6 |
| `app/api/scim/v2/[...path]/route.ts` | SCIM 2.0 (FR-65 to FR-69) through `server/scim/router.ts` | 10 |
| `app/api/auth/sso/start/route.ts`, `app/api/auth/sso/callback/route.ts` | OIDC sign-in and test flows (FR-58 to FR-61) | 9 |
| `app/api/enterprise/sweep/route.ts` | The enterprise sweep (FR-6) | 1 |
| `app/api/exports/[exportId]/route.ts` | Redirects a permitted requester to a fresh signed storage URL (FR-74) | 11 |

Output types row 1 writes in `packages/validators/src/enterprise.ts` so UI rows build against them before the services exist: `CapabilityKey`, `CapabilityRow`, `Authority`, `CapabilityExplain`, `TeamView`, `TeamSummary`, `GuestView`, `GuestGrantInput`, `GuestGrantView`, `SharedWithMeView`, `AuditFilters`, `AuditEntry` (`{ id, source: "activity" | "admin", at, actor: { id, label, role, roleNow, teams, guest }, via: { kind, label }, area, action, sentence, target: { type, id, label, href }, details? }`), `ApiScope`, `ApiTokenView`, `WebhookEventType` (the catalog), `WebhookEndpointView`, `WebhookDeliveryView`, `ImportItemInput` (discriminated: `page` { sourceKey, parentKey?, title, markdown, importedFrom }, `database` { sourceKey, parentKey?, title, properties }, `row` { sourceKey, databaseKey, title, cells, pageKey? }, `task` { sourceKey, title, description?, status?, assignee?, due?, team?, decisionNumber? }), `ImportJobView`, `SsoView`, `ScimView`, `DataControlsView`, `ExportView`; and the REST response schemas (`restDecision`, `restDiscussion`, `restReply`, `restPage`, `restTask`, `restMember`, `restTeam`, `restActivity`, `restAuditEntry`, `restError`).

## Features

### Teams (row 2)

- `server/teams/team.service.ts`: `list`, `get` (by handle), `create` and `update` (handle rules; collision check against current full members' usernames; `MANAGE_TEAMS`), `setArchived` (archive removes channel links' future sync, keeps rows; bumps the capability version), `addMembers` / `removeMember` / `setLead` (`MANAGE_TEAMS` or lead; guests refused; TEAM_ADDED notification through `planTeamAdded`; one TEAM_MEMBERS_CHANGED activity event), `owned` (decisions and tasks by `teamId`).
- `server/teams/team-mentions.ts` `teamMentionRecipients(db, { workspaceId, text, writerId, canRead: (userIds) => Promise<string[]> })` (row 1 stub returns `[]`; row 2 fills): `extractMentions` handles, minus usernames of full members (a person wins), active teams of the workspace, up to 100 members, filtered by `canRead` (participants for conversations, `readersAmong` for pages, full members for discussions and tasks), minus the writer and people already mentioned. The four planners (messages, discussion comments, pages, tasks) call it through row 1's slot lines and mark the notification "mentioned @handle".
- `server/teams/team-channels.ts`: `addToChannel` (steward or manager; inserts `ConversationTeam`; joins missing team members with `viaTeamId`), `removeFromChannel` (removes members whose only path was this team, `viaTeamId = team.id`), `syncTeamChannels(tx, teamId, { added, removed })` called by `addMembers` and `removeMember`; uses H3's membership helpers so counts, system lines and live notices stay right.
- Decision and task team: the record and task detail show a team chip (slot lines); `CreateDecisionForm` and the details panel get a **Team** select (slot); lists get a team filter (slot in the H2 decision filters and the H5 task filters).
- Client (`components/teams/*`): `TeamsDirectory.tsx`, `TeamPage.tsx` (tabs), `TeamDialog.tsx`, `TeamMembers.tsx`, `TeamSelect.tsx`, `TeamChip.tsx`, `AddTeamToChannel.tsx`, `teamMentionItems.ts` (composer suggestions); routes `app/(workspace)/workspace/[workspaceId]/teams/page.tsx` and `teams/[handle]/page.tsx`.

### Roles and permissions (row 3)

- `server/permissions/permissions.service.ts`: `matrix` (defaults merged with rows, grants with team and person labels), `setLowestRole` (owner via `MANAGE_SECURITY`; allowed values only; upsert or delete when equal to default; POLICY_CHANGED; version bump), `addGrant` / `removeGrant` (grantable per `CAPABILITIES`; active team or full member; `TEAM_OWN` only for `FINALIZE_DECISION` team grants; 50 per workspace; CAPABILITY_GRANTED / REVOKED; version bump), `explain` (owner, admins, or self).
- Authority display: `lib/enterprise/authority.ts` `authorityLabel(authority, teams)`; the decision record's finalize line and the activity sentence for DECISION_FINALIZED and DECISION_SUPERSEDED show it (slot lines in the record header and `RecentActivity.tsx`).
- Client (`components/permissions/*`): `PermissionsPage.tsx` (matrix table with selects for the owner, read-only otherwise), `GrantDialog.tsx`, `ExplainPanel.tsx` ("What can this person do?"), `YourPermissions.tsx` (in Settings → Your workspaces), `useCapabilities.ts` (row 1, complete, wraps `permissions.mine`).

### Guests (row 4)

- `server/guests/guest-access.ts` fills row 1's hooks: `guestConversationAccess` (grant of kind CHANNEL → participant with `post`), `guestPageGrantSql` (`EXISTS (SELECT 1 FROM "GuestGrant" g WHERE g."pageId" = p."id" AND g."userId" = $userId)`), `guestPageAccess` (READ or COMMENT), `guestDecisionAccess` (PARTICIPATE: read, react, own dissent).
- `server/guests/guest.service.ts`: `invite` (`INVITE_GUESTS`; target readability per grant with `requireConversation` / `requirePage` / decision membership as the inviter; existing full member refused; creates a single-use `WorkspaceInvite` with role GUEST, `guestGrants`, `guestExpiresAt`, `email`; sends the email through the existing Resend sender when configured; GUEST_INVITED), `invite.service.join` (slot: role GUEST applies grants and the expiry; a person already a full member keeps their role and the grants are dropped), `addGrant` / `removeGrant` (conversation membership added or removed with H3's helpers; emits `guest.changed` personal to the guest), `setExpiry`, `promote` (`INVITE_GUESTS` and `INVITE_MEMBERS`; deletes grants; role MEMBER; joins default channels), `remove` (as `removeMember` with guest clean-up), `sharedWithMe`, `grantTargets`.
- Sweep step `guestExpirySweep(now, deadline)`: GUEST_EXPIRING 3 days ahead (once, `guestExpiryNotifiedAt`), removal at the date (`via SYSTEM`).
- Labels: `components/common/GuestLabel.tsx` and a `guest` flag on the author shapes the message, reply, dissent, page comment and reaction queries already return (slot lines in their author renderers; the queries' author selects gain `role` through `memberRoleOf` in row 1's validators).
- Client (`components/guests/*`): `GuestsPage.tsx`, `InviteGuestDialog.tsx` (target search, access per kind, expiry), `GuestAccessDrawer.tsx`, `SharedWithMe.tsx` (guest home), `GuestNavigation.tsx` (the guest's reduced navigation, chosen in `WorkspaceNavigation` by a slot line when the viewer is a guest); route `app/(workspace)/workspace/[workspaceId]/shared/page.tsx`.

### Audit log (row 5)

- `server/audit/audit.service.ts` `list(userId, { workspaceId, filters, cursor })` (`VIEW_AUDIT_LOG`): one keyset query over `UNION ALL` of `ActivityEvent` (mapped to areas by kind through `ACTIVITY_AREA`) and `AuditEvent`, ordered by `(createdAt, id)` descending, filters pushed into both branches (people by actor id; team by `actorUserId IN (team members)`; area and actions; item by `subjectId` / `targetId` or a title match on the summary's `title` or the target label; via; dates), 50 rows; current roles and team chips loaded for the page's actors in one query; sentences from `lib/enterprise/audit-labels.ts`. The item filter's words read trigram indexes (`pg_trgm`; `ActivityEvent_words_idx` on an expression, so only in migration `20270107_audit_search`, and `AuditEvent_targetLabel_idx`); each way to match an item is its own query joined by `UNION`, because one `OR` over them reads every entry (#505). A word of one or two characters has no trigram and is still found by reading entries.
- `export` (`VIEW_AUDIT_LOG`, 5 a minute): up to 10,000 rows streamed into CSV (`lib/enterprise/audit-csv.ts`, RFC 4180 with BOM) or JSON Lines and returned as a download (a short-lived signed route reading the same filters) or, above that, a `WorkspaceExport` of kind AUDIT that row 11's export step builds; AUDIT_EXPORTED.
- Client (`components/audit/*`): `AuditLogPage.tsx` (table, stacked rows on phones), `AuditFilters.tsx` (URL-synced), `AuditDetails.tsx`, `NewEventsNotice.tsx`, `AuditExportButton.tsx`.

### API (row 6)

- `server/rest/auth.ts` `authenticateRest(request)` → `RestActor` (`{ kind: "person", userId, token }` or `{ kind: "workspace", workspaceId, token }`) using `verifyToken` (kinds PERSONAL and WORKSPACE), the per-workspace `ApiTokenBlock`, `USE_API` at use time for personal tokens, account state (closed or erased → 403); `restRateLimit(token, workspaceId, isWrite)` (`createRateLimitGuardByKey` keys `api-token`, `api-token-write`, `api-workspace`; headers from the limiter's remaining and reset).
- `server/rest/router.ts`: a small path router (method + pattern → handler with zod input, scope, and response schema); every handler runs inside `runWithVia({ via: "API", viaRef: token.id, viaLabel: token.name })` and `withLiveChanges`; errors mapped from `AppError` codes to FR-37's format; `Idempotency-Key` stored in Redis for 24 hours as `idem:<tokenId>:<key>` → response.
- Handlers `server/rest/handlers/*.ts`: person reads call the existing services with the token's user id (`decisionService.listByWorkspace`, `getById`, `discussionService`, `pageService` plus `pageToMarkdown`, task queries, `activityService.listByWorkspace`, `auditService.list` for `audit:read`); workspace-token reads use `server/rest/workspace-reader.ts` (queries with "every full member can read" predicates: public channels only, pages not private and not in a private database, no emails); writes call `decisionService.create`, `discussionService.create`, `commentService.create` with the person's id.
- `server/rest/openapi.ts` builds the document from the route table with `z.toJSONSchema`; `app/(marketing)/developers/page.tsx` renders the guide and links it (FR-40).
- Token management `server/tokens/api-token.service.ts` (personal and workspace; API_TOKEN_CREATED / REVOKED in each reachable workspace; emits `apitoken.changed`).
- Client: `components/settings/ApiTokens.tsx` (personal, in `SettingsPages.tsx` through a slot), `components/integrations/WorkspaceApi.tsx` (Organization → API), `components/integrations/TokenReveal.tsx` (shown-once panel with copy and announcement).

### Webhooks (row 7)

- `server/webhooks/outbox.ts` `enqueueWebhookEvents(tx, activity)` (row 1 stub is a no-op called from `recordActivity` with the created row; row 7 fills): skips quickly when the Redis flag `wh:has:<workspaceId>` is `0` (set on endpoint changes, read-through on miss); maps the activity kind to an event type (`lib/enterprise/webhook-events.ts`, the FRD catalog); builds the payload from the activity row (`summary`, actor with role and guest flag, `via`, subject URL from the app's routes); writes `WebhookEvent` and one `WebhookDelivery` per subscribed enabled endpoint with `nextAttemptAt = now`; registers an after-response attempt (`after()` from `next/server` through `server/webhooks/kick.ts`).
- `server/webhooks/deliver.ts` `attemptDelivery(deliveryId)`: loads endpoint and event, signs (`server/webhooks/signature.ts` `signWebhook(body, secret, t)`; both secrets during the overlap), posts with `safeRequest` (10 s, 64 KB response read, no redirects), records status, duration, error code and the response excerpt, schedules the next attempt from the limits schedule or marks FAILED, updates `consecutiveFailures` and `failingSince`, and turns the endpoint off per FR-48 (WEBHOOK_DISABLED notification and admin event); emits `webhook.changed` (w).
- Sweep step `webhookSweep(now, deadline)`: due PENDING deliveries in `nextAttemptAt` order, at most 20 in parallel, within the budget.
- `server/webhooks/webhook.service.ts`: endpoint CRUD (`MANAGE_INTEGRATIONS`; `checkPublicUrl` and a resolution check at save; 10 per workspace; sealed secret `whsec_…` returned once), `rotateSecret` (previous kept 24 hours), `test` (a `ping` event to that endpoint only), `deliveries`, `delivery`, `redeliver` (a new delivery row for the same event).
- Client (`components/integrations/webhooks/*`): `WebhooksPage.tsx`, `EndpointDialog.tsx` (event checklist grouped by area), `EndpointPage.tsx`, `DeliveriesTable.tsx`, `DeliveryDrawer.tsx`; the Developers page gains "Verifying signatures" (row 6 owns the page; row 7 fills its marked section).

### Imports (row 8)

- Client parsing (`lib/imports/*`, pure and unit-tested): `readUpload(files)` (fflate unzip, nested Notion zips, size and count limits), `parseMarkdownSet(entries)` (titles, tree from folders, links between files as `sourceKey` references), `parseCsv(text)` (RFC 4180, header row, type inference), `parseNotion(entries)` (id suffix stripping, `_all.csv` preferred, row pages matched to rows by title and id, image and attachment references replaced by a "not imported" note), `planImport(parsed)` → preview counts, warnings and ordered batches (parents before children, databases before rows).
- `server/imports/import.service.ts`: `start` (`IMPORT_DATA`; one running import per person per workspace; IMPORT_STARTED), `addBatch` (idempotent by `(jobId, sourceKey)` through `ImportItem`; under `runWithVia({ via: "IMPORT", viaRef: job.id, viaLabel })`; pages through `pageService` creation with `createDocFromJson(markdownToPageJson(markdown))` after rewriting `sourceKey` links to created page ids (two passes: create, then `editPageDoc` for links to pages created in later batches); databases and rows through `database.service`; tasks through `task.service` with column mapping; sets `importJobId`; no per-item activity), `finish` (IMPORT_COMPLETED activity with counts, IMPORT_FINISHED notification), `cancel`, `undo` (moves pages and databases to the trash through `pageService`, deletes untouched tasks, IMPORT_UNDONE activity and admin event).
- Sweep step `importSweep`: cancels RUNNING jobs older than 24 hours and prunes `ImportItem` 8 days after completion.
- "Imported from …" line: `components/imports/ImportedFrom.tsx` in the page header and task detail (slots).
- Client (`components/imports/*`): `ImportsPage.tsx`, `NewImportDialog.tsx`, `ImportPreview.tsx` (counts, warnings, CSV mapping), `ImportProgress.tsx` (batches, resume from `importer.get`).

### Single sign-on (row 9)

- `server/sso/domains.ts`: `addDomain` (owner; normalization with `domainToASCII`; public-provider list `lib/enterprise/public-email-domains.ts`; 10 per workspace), `checkDomain` (`resolveTxt("_commons-verify.<domain>")` with a 3-second timeout; first verifier wins through the partial unique index), `removeDomain` (turns `ssoRequired` off when no verified domain remains); sweep step `domainSweep` (pending domains every 10 minutes until `checkUntil`).
- `server/sso/oidc.ts`: `configFor(connection)` (`openid-client` `discovery` with `customFetch` set to `safeRequest`, 5-second timeout, cached in memory for 10 minutes per issuer and client; `allowInsecureRequests` only for the test issuer outside production); `startFlow({ workspaceId, intent: "signin" | "test" | "link", email?, next })` stores `{ codeVerifier, state, nonce, workspaceId, intent, userId? }` in Redis for 10 minutes (single use, as `oauth.service`) and returns `buildAuthorizationUrl(...)` with `scope: "openid email profile"`, `login_hint`; `finishFlow(callbackUrl)` runs `authorizationCodeGrant` with the stored checks, reads claims (and `fetchUserInfo` when `email` is absent), and enforces FR-60.
- `server/sso/sso.service.ts`: `get`, `saveConnection` (owner; seals the secret; clears `testedAt` on change; SSO_CONFIGURED), `removeConnection` (turns SSO and enforcement off), `startTest`, `setEnabled` (requires a test since the last change), `setRequired` (requires the actor's own passed test; owner excluded; ends affected sessions with `invalidateUserSessions` for each affected member's non-SSO sessions; SSO_ENFORCED), `lookup` (public, rate limited; answers only `{ sso }`).
- `server/sso/sign-in.ts` `completeSsoSignIn(identity, flow, client)`: FR-61's order (linked identity; existing account → a pending "link" record reusing `oauth.service`'s pending step and its UI with `kind: "sso-link"`; JIT managed account through the existing account creation path with `managedByWorkspaceId`; refusal); `startSession(..., "SSO")` with `ssoWorkspaceId`; SIGNED_IN with method SSO; SSO_SIGN_IN; adds MEMBER membership when missing (guests refused).
- Enforcement `server/sso/enforcement.ts` `assertSignInAllowed(userId, method)` (row 1 stub returns; row 9 fills), called by row 1's slot lines in `auth.service` (password sign-in), `oauth.service` (Google and GitHub sign-in and "add a password"): refuses when the person is a non-owner full member of a workspace with `ssoRequired` whose verified domains include their email's domain.
- Routes `app/api/auth/sso/start/route.ts` (`?email=` or `?workspace=&intent=test`) and `app/api/auth/sso/callback/route.ts` (redirects to `next`, the pending step, or the settings page for tests).
- Client: `components/auth/SsoButton.tsx` and `SsoEmailStep.tsx` (sign-in and sign-up pages, slot lines in `LoginForm.tsx` and `RegisterForm.tsx`), `components/sso/DomainsAndSso.tsx`, `DomainRow.tsx`, `ConnectionForm.tsx`, `RequireSsoDialog.tsx`.
- Stand-in issuer: `e2e/helpers/oauth-provider.mjs` gains `/sso/.well-known/openid-configuration`, `/sso/jwks`, `/sso/authorize`, `/sso/token`, `/sso/userinfo` with an RS256 key generated at start and configurable claims (email, `email_verified`, subject) per test.

### Required two-step (FR-81 to FR-87)

**Data.** Migration `20270108_require_two_step`: `Workspace.twoStepRequired BOOLEAN NOT NULL DEFAULT false` and the `AuditAction` values `TWO_STEP_REQUIRED` and `TWO_STEP_NOT_REQUIRED`. Additive, no backfill.

**One idea: a held person is not a member.** Guests already fail closed because every `WorkspaceMember` read in `server/**` goes through a few helpers, checked by a scan test. The rule uses the same helpers instead of a check in each router.

- `server/two-step/context.ts` keeps, for the length of a request, who is asking and which workspaces hold them back (an `AsyncLocalStorage`, like `actor-context.ts`).
- `server/two-step/requirement.ts` `runAsViewer({ id, sessionId }, work)` fills it with one query: memberships of workspaces with the rule, when the account has no two-step, minus the workspace whose SSO started this session. A failed query fails the request.
- `server/enterprise/membership.ts` and `getMembershipRole` leave held workspaces out, only when the person asked about is the one asking. Mentions, assignee pickers and member lists of other people do not change.
- Reads of the caller's own membership that cannot use those helpers use `notHeldWhere` or `notHeldSql`. The scan test lists each raw read with the reason it does not need the hold, so a new one fails CI until someone decides.
- tRPC also refuses early: when the input names a held `workspaceId`, the error is `FORBIDDEN` with the workspace's name and `data.twoStep`, so the app shows the set-up page and not "no access". Only `workspace.leave` is allowed through.

**Every path, and where it is enforced**

| Path | Enforced by |
| --- | --- |
| tRPC queries and mutations, AI features included | `runAsViewer` in the base procedure of `server/api/trpc.ts`; early refusal by `workspaceId`; the membership helpers for items addressed by id |
| Workspace list | `workspace.listForUser` still lists the workspace (name only, marked `twoStepNeeded`), so the person can find it; the mark is added after the cache |
| Home, pulse, search, pins, saved views, reminders, scheduled messages, preferences | the membership helpers, `notHeldWhere`, `notHeldSql` |
| Conversations, pages, decisions, polls and everything given to a guest | `requireConversation`, `requirePage`, `guest-access.ts` |
| Attachments, avatars | `app/api/files/[id]` in `runAsViewer`; avatars carry no workspace content |
| Exports: page, decision record, audit log, workspace export, account data | each route in `runAsViewer`; the account export leaves out held workspaces and lists them in `leftOut` |
| Live channels and tokens (Ably and local stream) | `liveChannelsFor`, in `runAsViewer`; open connections are revoked when the rule is turned on or two-step is turned off |
| Presence and page editing | `requirePage`, `app/api/realtime/presence`, the checkpoint route |
| Personal API tokens (REST) | `handleRest` runs the person in `runAsViewer` without a session: 403 for a workspace address, 404 for an item |
| Notifications in the app | still stored, hidden until the person turns on two-step |
| Push and badge counts, digests | `heldPairs` in `push.service.ts` and `digest.service.ts` (no request there) |
| Guest invitation and email change emails | sent to an address, with no workspace content beyond the invitation itself |
| Public Premises pages | public facts, no workspace membership |
| Workspace API tokens, SCIM, webhooks, sweeps | not people: no viewer, so no hold |

Accepted limits, in writing:
- A signed file URL already given out works until it expires (at most 15 minutes).
- A message scheduled before the rule is still sent. It gives the sender no access.
- A notice on a person's own live channel carries ids only, as today.

**Rule service.** `server/two-step/rule.service.ts` and router `twoStepRule`: `get` (owner), `set` (owner; locks the workspace, then the owner's user row, checks their two-step, writes the audit event in the same transaction) and `people` (Owner and Admin, only while the rule is on; user ids only). `twoStepService.disable` and `workspaceService.transferOwnership` take the same user row lock, so a rule turned on and a two-step turned off at the same moment cannot both succeed.

**Google and GitHub today.** They ask for the Commons code when the account has two-step on (`oauth.service.ts`). When it is off they ask for nothing, and the provider does not tell Commons whether it asked. So a Google or GitHub session is held like a password session. An account without a password can turn on two-step.

**Live.** `twostep.changed` (w, and u for each person affected) → `workspace.listForUser`, `workspace.getById`, `twoStepRule.get`, `twoStepRule.people`, `security.twoStep`. For the person affected it also restarts the live connection, so channels match what they may open.

**Client.** `components/two-step/TwoStepRulePage.tsx` and `RequireTwoStepDialog.tsx` (route `settings/two-step`), `TwoStepGate.tsx` in `WorkspaceAppShell` (in place of the page, from `listForUser.twoStepNeeded` or the `data.twoStep` of a refused `getById`; it stays until the recovery codes are saved), the warning in `TwoStepSettings.tsx`, and the **No two-step** label (`NoTwoStep.tsx`) in the members list and the guests table. The workspace switcher and **Your workspaces** mark a held workspace.

### SCIM (row 10)

- `server/scim/auth.ts`: `verifyToken` kind SCIM; 300 requests a minute per token; touches `lastUsedAt`.
- `server/scim/router.ts` and `server/scim/handlers/*`: `ServiceProviderConfig`, `ResourceTypes`, `Schemas` (static documents in `lib/scim/documents.ts`), `Users` list (`filter` parser `lib/scim/filter.ts` supporting `eq` on `userName`, `externalId`, `emails.value`, and `and`; anything else → 400 `invalidFilter`), get, create, replace, patch (`lib/scim/patch.ts`: `replace`, `add`, `remove` on `active`, `name.*`, `displayName`, `externalId`, `emails`; path or value-object forms Okta and Entra ID send), delete; `lib/scim/user.ts` maps `ScimIdentity` and the account to the SCIM User resource.
- `server/scim/provision.ts`: `createUser` (verified domain check; existing account → membership MEMBER and an in-app notification; else a managed account), `deactivate` (`workspaceService.removeMember` core with actor SCIM; sessions: all for a managed account, otherwise those with `ssoWorkspaceId` of this workspace; managed account left in no workspace → `accountService.close` without password through a system path), `reactivate`, `updateProfile`; everything inside `runWithVia({ via: "SCIM", viaRef: token.id, viaLabel: token.name })` with admin events.
- `server/scim/scim-token.service.ts` (owner; requires a verified domain and a saved connection; 3 active).
- Client: `components/sso/ScimSettings.tsx`.

### Data retention and workspace export (row 11)

- `server/data/retention.service.ts`: `setMessageRetention` (owner; computes whether existing messages would be deleted; sets `retentionStartsAt`; RETENTION_CHANGED), `setAuditRetention`; sweep step `retentionSweep(now, deadline)`: for each workspace due (once a UTC day, `retentionRunAt`) and past `retentionStartsAt`, deletes in batches of 500 by conversation and `createdAt < now - days`, skipping messages referenced by a decision's source (and their thread root) and unsent scheduled messages; closes and deletes polls on deleted messages; queues attachments to `DeletedFile`; recomputes `lastMessageAt`; writes RETENTION_RUN with counts; emits `conversation.changed` per touched conversation.
- `server/data/workspace-export.ts`: `startExport` (`EXPORT_WORKSPACE`; storage configured; one running, 3 a day); sweep step `exportSweep(now, deadline)` builds QUEUED exports: writes files with `fflate`'s streaming `Zip` into memory chunks and uploads to storage at `exports/<workspaceId>/<exportId>.zip` (multipart for large files through the R2 client), reusing `page-export.service` (Markdown per page), `lib/pages/csv.ts` (databases), `work-export.ts` (tasks and projects), the decision record loader (full record with authority), `audit-csv.ts` (audit), and a generated `README.md`; marks READY with size and `expiresAt` (7 days), notifies EXPORT_READY, WORKSPACE_EXPORTED; also builds AUDIT exports for row 5; deletes expired files and marks them EXPIRED.
- Route `app/api/exports/[exportId]/route.ts`: checks the requester (or `EXPORT_WORKSPACE` / `VIEW_AUDIT_LOG` by kind) and redirects to a 15-minute signed URL.
- Client (`components/data/*`): `DataPage.tsx`, `RetentionForm.tsx`, `RetentionBanner.tsx`, `ExportsList.tsx`.

## Live updates

- `packages/validators/src/live.ts` (row 1): `LIVE_KINDS` gains `team.changed` (w, x = team id), `permissions.changed` (w), `guest.changed` (w; and personal u for the guest), `audit.appended` (w), `apitoken.changed` (personal u; and w for workspace tokens), `webhook.changed` (w, x = endpoint id), `import.changed` (w, x = job id), `sso.changed` (w), `data.changed` (w).
- `server/live/fromActivity.ts` (row 1): TEAM_* → `team.changed` (w, x); IMPORT_COMPLETED and IMPORT_UNDONE → `import.changed` and `page.changed` (w); MEMBER_ADDED or MEMBER_REMOVED with role GUEST also → `guest.changed` (w).
- `lib/live/rules.ts` (row 1):
  - `team.changed` → `team.list` (w), `team.get` (x), `team.owned` (x), `team.mentionable` (w), `permissions.matrix` (w), `permissions.mine` (w), `permissions.explain` (w), `audit.filterOptions` (w).
  - `permissions.changed` → `permissions.matrix`, `permissions.mine`, `permissions.explain` (w).
  - `guest.changed` → `guest.list` (w), `guest.sharedWithMe` (w and u), `workspace.listMembers` (w), `conversation.list` (u), `page.tree` (u), `decision.getById` (u).
  - `audit.appended` → `audit.list` (w; the page turns it into the "new events" count, it does not reorder the list).
  - `apitoken.changed` → `apiToken.listMine` (u), `apiToken.listWorkspace` (w).
  - `webhook.changed` → `webhook.list` (w), `webhook.get` (x), `webhook.deliveries` (x), `webhook.delivery` (x).
  - `import.changed` → `importer.list` (w), `importer.get` (x).
  - `sso.changed` → `sso.get` (w), `scim.get` (w).
  - `data.changed` → `dataControls.get` (w), `dataControls.exports` (w).
  - `membership.added`, `membership.removed` and `membership.role` gain `guest.list`, `team.list`, `team.get`, `permissions.mine`, `permissions.explain`, `sso.get` (affected count) and `scim.get`.
  - `decision` shared list gains `team.owned`; `task.changed` gains `team.owned`; `conversation.changed` gains `team.get`.
- `server/live/personal.ts` (row 1): `apiToken.*` mutations emit `apitoken.changed` to the owner; guest grant changes emit `guest.changed` to the guest.
- Every row's Playwright test checks that a second browser context updates (two people, or two tabs for personal changes) (FR-76).

## Client

| Area | Files |
| --- | --- |
| Shell (row 1, then owners) | `components/organization/OrganizationNav.tsx` (the settings group, entries shown by `useCapabilities`), route shells `app/(workspace)/workspace/[workspaceId]/settings/{teams,permissions,guests,audit,api,webhooks,imports,sso,scim,data}/page.tsx` each rendering its row's page component (stubs render "Coming soon" only in development builds, nothing in production until filled); `hooks/useCapabilities.ts` (complete) |
| Teams (row 2) | `components/teams/*`; routes `teams/page.tsx`, `teams/[handle]/page.tsx` |
| Permissions (row 3) | `components/permissions/*` |
| Guests (row 4) | `components/guests/*`, `components/common/GuestLabel.tsx`; route `shared/page.tsx` |
| Audit log (row 5) | `components/audit/*` |
| API (row 6) | `components/settings/ApiTokens.tsx`, `components/integrations/WorkspaceApi.tsx`, `TokenReveal.tsx`; `app/(marketing)/developers/page.tsx` |
| Webhooks (row 7) | `components/integrations/webhooks/*` |
| Imports (row 8) | `components/imports/*`, `lib/imports/*` |
| SSO (row 9) | `components/auth/SsoButton.tsx`, `SsoEmailStep.tsx`, `components/sso/DomainsAndSso.tsx`, `DomainRow.tsx`, `ConnectionForm.tsx`, `RequireSsoDialog.tsx` |
| SCIM (row 10) | `components/sso/ScimSettings.tsx` |
| Data (row 11) | `components/data/*` |

Design follows `docs/DESIGN_SYSTEM.md` (dashboard layout, full width, Canopy tokens), light and dark, phone to desktop. Admin pages use the existing `DataTable` with stacked rows below 640 px, the global select arrows and `!outline-none` field rule, and the settings frame's second column. Secrets shown once use a monospace field with a labelled copy button and a warning in coral. The "Guest" label is a small outlined chip with the word, never colour alone.

**Cross-row stubs.** Every component, hook or service one row needs from another is created by row 1 as a typed stub with its final props or signature (components render nothing; services throw `SERVICE_UNAVAILABLE`; planners return `[]`; hooks return safe defaults). The owning row replaces the stub body. Stubs: `teamMentionRecipients` (returns `[]`), `syncTeamChannels` (no-op), `TeamChip`, `TeamSelect`, `TeamFilter`, `teamMentionItems` (returns `[]`) (row 2); `authorityLabel` (returns the role name), `YourPermissions` (row 3); `guestConversationAccess` (null), `guestPageGrantSql` (`FALSE`), `guestPageAccess` (null), `guestDecisionAccess` (null), `applyGuestInvite` (refuses GUEST invites), `GuestLabel` (renders nothing), `GuestNavigation`, `guestExpirySweep` (row 4); `ACTIVITY_AREA` (complete in row 1), `AuditExportButton` (row 5); `ApiTokens` (row 6); `enqueueWebhookEvents` (no-op), `webhookSweep` (row 7); `ImportedFrom`, `importSweep` (row 8); `assertSignInAllowed` (allows), `SsoButton`, `domainSweep` (row 9); `ScimSettings` (row 10); `retentionSweep`, `exportSweep`, `RetentionBanner` (row 11).

**Slot lists.** Each shared file gets a marked list, one placeholder line per row; a row replaces only its own line, so parallel rows conflict only on adjacent single lines, resolved on rebase (the H2 to H6 pattern):

```tsx
{/* H7 slots (<place>): enterprise rows replace their own placeholder with one line. */}
{/* H7 row 4: <GuestLabel member={author} /> */}
{/* /H7 slots */}
```

| Shared file | Slots |
| --- | --- |
| `components/workspace/WorkspaceSettings.tsx` | Organization group: row 1 `OrganizationNav` (complete) |
| `components/workspace/WorkspaceNavigation.tsx` | sections: row 2 "Teams"; guest switch: row 4 `GuestNavigation` |
| `components/workspace/WorkspaceMembersPanel.tsx` | row 2 team chips per member; row 4 "Guests" tab link |
| `components/settings/SettingsPages.tsx`, `settingsIndex.ts` | row 3 `YourPermissions` (Your workspaces); row 6 `ApiTokens` |
| `components/auth/LoginForm.tsx`, `RegisterForm.tsx` | row 9 `SsoButton` |
| Author renderers (`components/conversation/MessageItem.tsx`, discussion reply item, dissent list, page comment, reactions list, people picker row) | row 4 `GuestLabel` |
| Composer mention suggestions (discussion and message textareas, page editor mention extension) | row 2 `teamMentionItems` |
| `components/decision/CreateDecisionForm.tsx`, decision details panel, decision record header | row 2 `TeamSelect` / `TeamChip`; row 3 authority line on the finalize stamp |
| Decision list filters (H2 saved views) and task filters (H5) | row 2 `TeamFilter` |
| Task detail and task form (H5) | row 2 `TeamSelect` / `TeamChip`; row 8 `ImportedFrom` |
| `components/pages/PageHeader.tsx` | row 8 `ImportedFrom` |
| Conversation member dialog (H3) | row 2 `AddTeamToChannel` |
| `components/activity/RecentActivity.tsx` | sentences for TEAM_* and IMPORT_* (row 1, complete); `via` suffix (row 1, complete); authority suffix (row 3) |
| `components/workspace/InviteLinks.tsx` | row 4 "Guest invites" tab link |
| `server/services/message.notifications.ts`, discussion comment planner, `page-notifications/*`, `task-mentions.ts` | row 2 `teamMentionRecipients` call |
| `server/services/conversation.access.ts` (`requireConversation`), `server/pages/page.access.ts` (`readablePageFilter`, `readablePageWhere`, `requirePage`), `decision.service.ts` (`getById`), `dissent.service.ts`, `reaction.service.ts` | row 4 guest hooks (row 1 adds the calls with stubs) |
| `server/services/invite.service.ts` (`join`) | row 4 `applyGuestInvite` |
| `server/services/activity.service.ts` (`recordActivity`) | row 7 `enqueueWebhookEvents` (row 1 adds the call with the stub) |
| `server/services/auth.service.ts`, `oauth.service.ts` | row 9 `assertSignInAllowed` (row 1 adds the calls with the stub) |
| `server/services/workspace.service.ts` (`removeMember`, `leave`) | row 2 team clean-up is automatic (cascade) plus `syncTeamChannels` for via-team memberships; row 10 reuses the removal core (extracted by row 1 as `removeMemberCore(tx, workspaceId, userId, actor)`) |
| `server/enterprise/sweep.ts` | rows 4, 7, 8, 9, 11 steps |
| `server/services/notification.service.ts`, `notification.preferences.ts`, `NotificationDropdown.tsx` | the five new kinds (row 1 types and links; planners in rows 2, 4, 7, 8, 11) |
| `app/(marketing)/developers/page.tsx` | row 7 "Webhooks and signatures" section |

## Security and privacy

- **Access:** every procedure checks authentication and membership through `requireWorkspaceAction` (capabilities) or the guest-aware helpers; owner-only actions use `MANAGE_SECURITY`; the REST API and SCIM authenticate only with their own token kinds (a session JWT is never accepted on `/api/v1` or `/api/scim/v2`, and an API token is never accepted by tRPC).
- **Guests:** fail closed by construction (`getMembershipRole` null, no actions, scan test, guest matrix test). Guests join the workspace live channel like members, since live notices carry only ids and every refetch is a checked query; their tabs refetch only guest-aware queries.
- **Tokens:** 32 random bytes, SHA-256 at rest, constant-time comparison, ids not secret, last four for recognition, expiry required, revocation immediate (no cache of positive results beyond the request), `lastUsedAt` without IPs; token values are redacted from request logging by a pattern (`cmns_(pat|ws|scim)_…`) added to the tRPC and route error reporters.
- **Sealed secrets:** AES-256-GCM with per-purpose keys; never returned after creation; rotation of `SECRETS_ENCRYPTION_KEY` is documented as "re-enter SSO secrets and rotate webhook secrets" (January list: a rotation command).
- **SSO:** PKCE, `state`, `nonce`, single-use 10-minute flows in Redis, exact redirect URI, ID token validated by `openid-client`, discovery and JWKS fetched through the safe agent, email domain bound to the workspace's verified domains, no automatic linking of existing accounts, owner exempt from enforcement, sessions ended on enforcement and deprovisioning.
- **SCIM:** owner-created tokens, hashed; limited to the workspace's verified domains; cannot touch the owner; every operation audited.
- **Webhooks:** SSRF protection at save and per attempt with pinned resolution, HTTPS only, no redirects, bounded time and response size, signatures with timestamps (receivers reject older than 5 minutes per the docs), content-free payloads.
- **Imports:** parsed on the device, re-validated on the server (titles, Markdown size, property types, link targets restricted to created ids and `isAllowedLink`), no HTML passthrough, batch size limits.
- **Audit:** admin events written in the same transaction as the change; details stripped of secret-like keys; IP addresses only on admin events, pruned with them.
- **Retention:** owner only, 7-day notice, decision sources kept, counts audited.
- **Export and erasure:** row 12 (FR-79).

## Performance

- Capability checks: one Redis read on a hit; on a miss one query for the membership, policy rows and grants (indexed by workspace and capability) and one for the person's active team ids; under 5 ms p95 cached.
- Audit list: keyset on `(createdAt, id)` with the new `AuditEvent` indexes and `ActivityEvent`'s existing `[workspaceId, createdAt desc, id desc]` index (plus the new actor index for person filters); each branch limited to 51 rows before the merge; under 500 ms p95 on 200,000 rows.
- REST lists reuse the services' indexed queries with cursors; workspace-token reads use the same indexes with simpler predicates.
- Webhook enqueue: one Redis read when a workspace has no endpoints; otherwise one indexed read of endpoints (at most 10) and two inserts.
- Team mentions: one query for active team handles in the workspace (cached per request), one for members, one readability filter batch.
- Retention: batches of 500 by `(conversationId, createdAt)`; exports stream rows in pages of 500.
- Seeded timing tests (rows 1, 2, 5, 6): 200,000 audit rows, 10,000 decisions and discussions, 100-member teams.

## Alternatives considered

- **SAML first.** More enterprises ask for SAML by name, but every major IdP also speaks OIDC and SAML's XML signatures are a known risk; SAML is first on the January list.
- **An identity broker.** Not free beyond small tiers and adds a vendor to the sign-in path.
- **Guests as a separate table.** Fails closed but breaks the foreign keys that make guest content attributable (see Design overview).
- **Custom roles.** More flexible, harder to explain and audit; capabilities with grants cover the jobs in the PRD.
- **Webhooks with full content.** Simpler for receivers, but it would bypass permissions and send private bodies to third parties; content-free payloads plus the permissioned API keep the record's rules in one place.
- **Queues for webhooks (Vercel Queues, QStash).** An outbox in Postgres with an after-response attempt and the sweep gives at-least-once delivery at $0 without another delivery path; QStash can be added later for faster retries.
- **Server-side import parsing.** Would need file storage or hit the 4.5 MB request limit; browser parsing with validated batches needs neither.
- **Retention for discussions and pages.** Decisions cite them; deleting them would break the record. Not in H7.
- **A tamper-evident hash chain over admin events.** Valuable for auditors, needs serialized writes or a sealing step; January list.
- **Organizations above workspaces.** Needed with billing; H7 keeps the workspace as the tenant.

## Test plan

| Requirement | Suite | Test |
| --- | --- | --- |
| Capability table, authority, labels, limits, audit sentences, CSV, SCIM filter and patch parsing, import parsers, webhook signature, blocked addresses, token format | unit (`lib/enterprise/*.test.ts`, `lib/imports/*.test.ts`, `lib/scim/*.test.ts`, `server/enterprise/*.test.ts`, `server/webhooks/signature.test.ts`) | Defaults equal today's matrix for every role and action; allowed values; authority precedence; every admin action and activity kind has a sentence; CSV quoting and BOM; `userName eq` and `and` filters, invalid filters; Okta and Entra ID patch bodies; Markdown titles and trees, Notion id stripping, `_all.csv`, nested zips, CSV inference; signature matches the documented recipe, both secrets during overlap; every blocked range including IPv4-mapped IPv6; token mint and parse |
| Live kinds and rules | node (`server/live/live.test.mjs`, `rules.paths.test.mjs`, extended in row 1) | New kinds validate; every path in the new rules exists; no rule targets a mutation |
| FR-1 to FR-6, FR-14, FR-17, NFR-1 to NFR-4, NFR-14 | real database (`server/api/enterprise.integration.test.mjs`, row 1) and node (`server/enterprise/membership.scan.test.mjs`) | Guest matrix with stubs (a GUEST membership is refused everywhere); scan passes; existing permission suites unchanged with no policy rows; `requireCapability` with policy rows and grants; cache invalidation on change; `via` on activity from `runWithVia`; `recordAudit` strips secret-like keys; seal round-trip and purpose separation; token verification paths; `safeRequest` refuses blocked addresses with an injected resolver; the sweep route runs empty steps; capability check timing |
| FR-7 to FR-13 | real database (`teams.integration.test.mjs`) and Vitest (`components/teams/*.test.tsx`) | Handles and collisions; members and leads; guests refused; archive; mentions notify once, respect readability, cap at 100, person wins; channel sync on add, join, leave and unlink; owning team filters; 100-member fan-out timing |
| FR-15, FR-16, FR-18, FR-19 | real database (`permissions.integration.test.mjs`) and Vitest (`components/permissions/*.test.tsx`) | Owner only; allowed values; grants to teams and people; `TEAM_OWN` finalize allowed and refused by team; authority stored and shown; explain for self and others; admin events |
| FR-20 to FR-26 | real database (`guests.integration.test.mjs`) and Vitest (`components/guests/*.test.tsx`) | Invite by email and username (email set up and not); join applies grants and expiry; channel read and post, page read and comment, decision read, react and dissent; everything else refused (the full guest matrix with real hooks); private targets only by readers; promote; expiry reminder and removal; labels in every author shape |
| FR-27 to FR-31 | real database (`audit.integration.test.mjs`) and Vitest (`components/audit/*.test.tsx`) | Union ordering and keyset paging; each filter; role at the time and now; export CSV and JSONL with the same rows; large export creates a job; AUDIT_EXPORTED; pruning by retention; 200,000-row timing |
| FR-32 to FR-40 | real database (`api-tokens.integration.test.mjs`, `rest-api.integration.test.mjs`) | Token create, list, revoke, block per workspace, expiry, closed account, lost `USE_API`; every endpoint for person and workspace tokens; scopes; writes attributed `via API`; idempotency; rate limits and headers; error format; OpenAPI document validates and lists every route; marker secrets never logged |
| FR-41 to FR-48 | real database (`webhooks.integration.test.mjs`, with an in-process receiver) | Endpoint rules and SSRF refusals at save and attempt; outbox in the same transaction; catalog mapping; payload has no bodies and no private items; signature verifies; retries on schedule with a fixed clock; redirects fail; delivery log and redeliver; auto-disable and notification; test ping; enqueue timing with no endpoints |
| FR-49 to FR-55 | real database (`imports.integration.test.mjs`) and Vitest (`components/imports/*.test.tsx`) | Batches idempotent; Markdown tree and links; CSV to database and to tasks with mapping; Notion fixture (40 pages, 2 databases); limits refused; resume; attribution and one activity event; undo moves to trash and keeps touched tasks |
| FR-56 to FR-63 | real database (`sso.integration.test.mjs`, with the stand-in issuer) | Domain add, verify (injected resolver), uniqueness, removal; connection save with discovery; test required; sign-in for a linked identity, JIT, existing account needing proof, refusal when JIT off, guest refused; ID token failures (nonce, audience, expiry, email unverified, wrong domain); enforcement refuses password, Google and GitHub for affected members and not the owner; sessions ended; admin events and security log |
| FR-81 to FR-87 | unit (`server/two-step/*.test.ts`), real database (`two-step-rule.integration.test.mjs`), Vitest (`components/two-step/*.test.tsx`), Playwright (`e2e/enterprise/require-two-step.spec.ts`, with axe) | Every path in the table, allowed and refused, for owner, admin, member, guest and SSO session; owner only; locks; transfer; audit; live in a second tab; every route that reads the session runs in `runAsViewer` (scan) |
| FR-64 to FR-69 | real database (`scim.integration.test.mjs`) | Conformance from RFC 7644 examples: discovery documents; list with filters and paging; create new and existing; uniqueness 409; replace; patch forms from Okta and Entra ID; deactivate removes membership and ends sessions; managed account closed when left nowhere; reactivate; delete; owner protected; rate limit; errors schema |
| FR-70 to FR-75 | real database (`data.integration.test.mjs`) | Retention notice and start date; run deletes old messages with reactions, revisions, polls and attachments queued, keeps decision sources and scheduled messages, never touches decisions, discussions, pages, tasks or activity (counts asserted); audit retention pruning; export contents with memory storage (expected files, no private items); not set up without storage; download route permissions |
| FR-76 to FR-79 | `account.integration.test.mjs`, `leave-workspace.integration.test.mjs` (row 12) | Export contents for H7 data; erasure deletes tokens, identities, team memberships and grants, keeps admin events as Former member |
| F1 to F11, FR-76, NFR-6 | Playwright (`e2e/enterprise/<area>.spec.ts`, one per row) | Each flow end to end with two people; the second context updates live (team sync, policy change hiding a control, guest unshare, new audit events, token list, delivery log, import progress, SSO state, retention banner); phone width; SSO against the stand-in issuer |
| NFR-5 | `e2e/a11y.spec.ts` (row 12) | Every new page, dialog and the guest home in light and dark: 0 violations; a keyboard-only flow creates a team, grants a capability and exports the audit log |
| FR-80 | Vitest (features, security, developers and roadmap tests) | Features, Security and Developers describe H7; Roadmap shows H7 shipped; Changelog entry at release |

Row 1 adds the script `test:enterprise-api` (`node --test --test-concurrency=1 "server/api/{enterprise,teams,permissions,guests,audit,api-tokens,rest-api,webhooks,imports,sso,scim,data}.integration.test.mjs"` plus `server/enterprise/membership.scan.test.mjs`) and its step in `.github/workflows/ci.yml`, and creates each suite file with a `test.todo` so the script runs before the owning row fills it. The Playwright job already starts the stand-in provider; row 9 extends it with the issuer routes, and row 7's receiver runs inside the test process.

## Rollout

1. **Merge into `dev`:** row 1 first (migration, validators, membership and capability core, guest plumbing, audit writer, `via`, tokens, sealing, network helpers, sweep, stubs, rules, slots; nothing visible changes: defaults equal today and no guests exist). Rows 2 to 11 in any order as their checks pass; row 4 (guests) should merge only after its guest matrix test passes with real hooks; rows 9 and 10 are independent and may spill into January without blocking the others. Row 12 last.
2. **Setup by the author:**
   - **Nothing is required.** Every feature works or says it is not set up.
   - **Recommended: `SECRETS_ENCRYPTION_KEY`.** In Vercel → project collab-platform-web → Settings → Environment Variables, add `SECRETS_ENCRYPTION_KEY` for Production with a random value of at least 32 characters (for example the output of `openssl rand -base64 48`), before anyone saves an SSO connection or creates a webhook. Without it, stored secrets are sealed with a key derived from `JWT_SECRET`, so rotating `JWT_SECRET` would then require re-entering SSO secrets and rotating webhook secrets.
   - **Enterprise sweep:** nothing to add. `.github/workflows/enterprise-sweep.yml` uses the existing `DIGEST_RUN_SECRET` repository secret and calls `https://collab-platform-web.vercel.app/api/enterprise/sweep`.
   - **Workspace export** uses the R2 variables already set for file uploads; guest invitation emails use the Resend variables already set for the digest (`DIGEST_DELIVERY=allowlist` still limits who receives email, so guest invites to addresses outside the allowlist show the copy-link fallback until a verified sending domain is set).
   - **Optional: try SSO and SCIM with Okta.** Create a free account on Okta's Integrator Free plan (developer.okta.com). Applications → Create App Integration → OIDC, Web Application; sign-in redirect URI from Commons' Domains and SSO page (`https://collab-platform-web.vercel.app/api/auth/sso/callback`); copy the issuer (`https://<your-okta-domain>`), client id and client secret into Commons. Domain verification needs a domain whose DNS you control. For SCIM, in the same Okta app enable provisioning (SCIM), base URL `https://collab-platform-web.vercel.app/api/scim/v2`, authentication "HTTP Header" with the token from Commons' SCIM page.
   - **Never set `OAUTH_TEST_ISSUER` in Vercel** (unchanged rule; production refuses it).
   - Redeploy after adding the variable.
3. **Release (author's go):** `migrate-production.yml` runs `20270104_enterprise` (after `20270103_intelligence`) with approval, then the deploy. Changelog entry: "Enterprise: teams, permissions with recorded authority, guests, an audit log, a public API and webhooks, imports from Markdown, CSV and Notion, single sign-on and SCIM, and data retention and workspace export".
4. **Backing out:** the migration is additive; with no policy rows, guests, endpoints or connections nothing behaves differently; removing an SSO connection ends enforcement at once; revoking tokens and turning off endpoints stop the API and webhooks per workspace; setting retention to Forever stops deletion (already deleted messages cannot be restored, hence the 7-day notice); UI rows can be reverted independently. Reverting row 1 after row 4 has merged requires removing guests first.

## Delivery plan

Row 1 merges first; rows 2 to 11 are built in parallel, each in its own worktree and branch, and merged one at a time when all checks pass (rebasing on the slot-list lines); row 12 last. One issue per row. Every row's pull request states its live rule and includes a two-context Playwright check (live updates by default).

| # | Pull request | Owns | Covers | Tests | Live rule |
| --- | --- | --- | --- | --- | --- |
| 1 | `Commons: Enterprise: data, capabilities, guest fail-closed core, audit writer, tokens, sweep, stub routers, live rules and slots (H7 FR-1 to FR-6, FR-14, FR-17)` | `prisma/schema.prisma`, migration `20270104_enterprise`; `packages/validators/src/enterprise.ts` (inputs, output types, REST schemas), edits to `live.ts` (kinds), `decision.ts` and `task.ts` (`teamId`), `workspace.ts`, `index.ts`; `server/env.ts` (`SECRETS_ENCRYPTION_KEY`, optional); `apps/commons/package.json` (`openid-client`, `undici`, `test:enterprise-api`) and the lockfile; `.github/workflows/ci.yml` step; `.github/workflows/enterprise-sweep.yml`; `lib/enterprise/capabilities.ts`, `limits.ts`, `audit-labels.ts`, `webhook-events.ts` (catalog data); `server/enterprise/membership.ts`, `membership.scan.test.mjs`, `capabilities.ts`, `actor-context.ts`, `audit.ts`, `seal.ts`, `tokens.ts`, `net.ts`, `sweep.ts`; `app/api/enterprise/sweep/route.ts`; `workspace.access.ts` (`getMembershipRole` null for guests), `workspace.permissions.ts` (new actions, `GUEST`, capability mapping), every raw and Prisma membership read converted (Code involved list) with guest hooks as stubs; `workspace.service.ts` (`listMembers`, `listForUser`, `removeMemberCore` extracted); enforcement wiring in `decision.service.ts` (finalize, supersede, authority, `teamId`, `createdVia`), `discussion.service.ts`, `comment.service.ts`, promote paths, `channel.service.ts`, `page.service.ts`, `database.service.ts`, `invite.service.ts`, `github.service.ts`, `task.service.ts` (`teamId`); `activity.service.ts` (`via` and the `enqueueWebhookEvents` call); H5 automation runner `runWithVia` line; `auth.service.ts` and `oauth.service.ts` (`assertSignInAllowed` calls); `notification.service.ts`, `notification.preferences.ts`, `NotificationDropdown.tsx` (five kinds); `RecentActivity.tsx` (sentences, `via`); `server/live/fromActivity.ts`, `personal.ts`, `lib/live/rules.ts`; `permissions.mine` and `hooks/useCapabilities.ts` (complete); every new router as a stub with final inputs and `root.ts` registrations; every cross-row stub (Client); `OrganizationNav.tsx` and the settings route shells; every slot list in the Slots table | FR-1 to FR-6, FR-14, FR-17, NFR-1 to NFR-4, NFR-7, NFR-8, NFR-14 | Vitest `lib/enterprise/*.test.ts`, `server/enterprise/*.test.ts`; node `live.test.mjs`, `rules.paths.test.mjs`, `membership.scan.test.mjs`; real DB `enterprise.integration.test.mjs` (guest matrix with stubs, capability defaults and timing, `via`, audit writer, tokens, sealing, network); all existing suites unchanged; empty suite files for rows 2 to 11 | Adds every kind, mapping and rule above; asserts no rule targets a mutation |
| 2 | `Commons: Teams: teams with handles, members and leads, @team mentions, teams in channels and owning teams on decisions and tasks (H7 FR-7 to FR-13)` | `server/teams/team.service.ts`, `team-mentions.ts`, `team-channels.ts`, `team.router.ts`; TEAM_ADDED planner; `components/teams/*`; team routes; slot lines: navigation "Teams", member chips, mention suggestions, planners' `teamMentionRecipients`, `TeamSelect` / `TeamChip` / `TeamFilter` in decision and task forms, record, lists, `AddTeamToChannel` | FR-7 to FR-13 | `teams.integration.test.mjs` (fan-out timing); Vitest `components/teams/*.test.tsx`; Playwright `e2e/enterprise/teams.spec.ts` (add a person to a team in one context: they join the team's private channel in theirs; `@platform` notifies) | `team.changed` (w, x) from activity; channel sync through H3's `conversation.changed`; notifications through `notification.created` |
| 3 | `Commons: Roles and permissions: capability matrix, grants to teams and people, team-scoped finalize and recorded authority (H7 FR-15, FR-16, FR-18, FR-19)` | `server/permissions/permissions.service.ts`, `permissions.router.ts` (all but `mine`); `lib/enterprise/authority.ts`; `components/permissions/*`; slot lines: `YourPermissions` in settings, authority on the decision record and in `RecentActivity` | FR-15, FR-16, FR-18, FR-19 | `permissions.integration.test.mjs`; Vitest `components/permissions/*.test.tsx`; Playwright `e2e/enterprise/permissions.spec.ts` (the owner lowers "Create pages" to Admin: the member's "New page" disappears in the other context; a team grant lets a member finalize; the record shows the authority) | `permissions.changed` (w); `permissions.mine` refetch hides controls live |
| 4 | `Commons: Guests: per-item access to channels, pages and decisions, labels, end dates and the guest home (H7 FR-20 to FR-26)` | `server/guests/guest-access.ts` (fills the hooks), `guest.service.ts`, `guest.router.ts`, `applyGuestInvite`, `guestExpirySweep`, GUEST_EXPIRING planner; `components/guests/*`, `components/common/GuestLabel.tsx`; the shared route; slot lines: `GuestNavigation`, `GuestLabel` in author renderers, Guests tab links, invite join | FR-20 to FR-26, NFR-2 (with real hooks) | `guests.integration.test.mjs` (the full guest matrix); Vitest `components/guests/*.test.tsx`; Playwright `e2e/enterprise/guests.spec.ts` (invite, accept, post in the granted channel with the label visible to members; unshare a page in one context and it disappears in the guest's) | `guest.changed` (w, u); conversation membership through `conversation.changed`; `membership.*` for join and removal |
| 5 | `Commons: Audit log: one admin timeline of activity and admin events with filters, CSV and JSON export and live new entries (H7 FR-27 to FR-31)` | `server/audit/audit.service.ts`, `audit.router.ts`; `lib/enterprise/audit-csv.ts`; `components/audit/*`; the audit settings page | FR-27 to FR-31 | `audit.integration.test.mjs` (200,000-row timing); Vitest `components/audit/*.test.tsx`; Playwright `e2e/enterprise/audit.spec.ts` (a role change in one context shows "1 new event" in the admin's audit log) | `audit.appended` (w) and every activity notice → `audit.list` count |
| 6 | `Commons: Public API: personal and workspace tokens, REST v1 endpoints, rate limits, OpenAPI and the Developers page (H7 FR-32 to FR-40)` | `server/tokens/api-token.service.ts`, `api-token.router.ts`; `server/rest/*` (auth, router, handlers, workspace reader, openapi); `app/api/v1/[...path]/route.ts`, `app/api/v1/openapi.json/route.ts`; `app/(marketing)/developers/page.tsx`; `components/settings/ApiTokens.tsx`, `components/integrations/WorkspaceApi.tsx`, `TokenReveal.tsx`; slot line: `ApiTokens` in settings | FR-32 to FR-40, NFR-3 (API part) | `api-tokens.integration.test.mjs`, `rest-api.integration.test.mjs` (timing); Vitest for token components and the OpenAPI builder; Playwright `e2e/enterprise/api.spec.ts` (create a token, propose a decision with `fetch`, it appears live "via API" in the other context) | `apitoken.changed` (u, w); API writes produce the usual activity notices |
| 7 | `Commons: Webhooks: signed, retried, SSRF-safe deliveries of workspace events with a delivery log (H7 FR-41 to FR-48)` | `server/webhooks/outbox.ts` (fills `enqueueWebhookEvents`), `deliver.ts`, `signature.ts`, `kick.ts`, `webhook.service.ts`, `webhook.router.ts`, `webhookSweep`, WEBHOOK_DISABLED planner; `components/integrations/webhooks/*`; the Developers page's webhook section | FR-41 to FR-48, NFR-10 (webhooks), NFR-13 | `webhooks.integration.test.mjs` (in-process receiver, fixed clock, injected resolver); Vitest components; Playwright `e2e/enterprise/webhooks.spec.ts` (finalize a decision: the delivery appears in the other context's log) | `webhook.changed` (w, x) |
| 8 | `Commons: Imports: Markdown, CSV and Notion exports into pages, databases and tasks with preview, resume and undo (H7 FR-49 to FR-55)` | `lib/imports/*`; `server/imports/import.service.ts`, `importer.router.ts`, `importSweep`, IMPORT_FINISHED planner; `components/imports/*`; slot lines: `ImportedFrom` in the page header and task detail | FR-49 to FR-55 | `imports.integration.test.mjs` (Notion fixture in `server/imports/fixtures/`); Vitest `lib/imports/*.test.ts`, components; Playwright `e2e/enterprise/imports.spec.ts` (import a Markdown zip; the other context's page tree shows the pages; undo removes them) | `import.changed` (w, x); pages through `page.changed` on completion |
| 9 | `Commons: Single sign-on: verified domains, OpenID Connect with a test sign-in, JIT accounts, safe linking and Require SSO (H7 FR-56 to FR-63)` | `server/sso/domains.ts`, `oidc.ts`, `sso.service.ts`, `sign-in.ts`, `enforcement.ts` (fills `assertSignInAllowed`), `sso.router.ts`, `domainSweep`; `app/api/auth/sso/start/route.ts`, `callback/route.ts`; `lib/enterprise/public-email-domains.ts`; `components/auth/SsoButton.tsx`, `SsoEmailStep.tsx`, `components/sso/DomainsAndSso.tsx`, `DomainRow.tsx`, `ConnectionForm.tsx`, `RequireSsoDialog.tsx`; the stand-in issuer routes in `e2e/helpers/oauth-provider.mjs`; slot lines in the login and register forms | FR-56 to FR-63, NFR-10 (OIDC), NFR-11 (OIDC) | `sso.integration.test.mjs`; Vitest components; Playwright `e2e/enterprise/sso.spec.ts` (configure against the stand-in, test, enable, sign in as a new person; require SSO and a password sign-in is refused) | `sso.changed` (w); sessions ended through the existing `profile.changed` / session notices |
| 10 | `Commons: SCIM 2.0 Users: provisioning tokens, discovery, users with filter and patch, deactivation and managed accounts (H7 FR-64 to FR-69)` | `server/scim/*` (auth, router, handlers, provision, token service), `lib/scim/*`; `app/api/scim/v2/[...path]/route.ts`; `scim.router.ts`; `components/sso/ScimSettings.tsx` | FR-64 to FR-69, NFR-11 (SCIM) | `scim.integration.test.mjs` (RFC 7644 conformance, Okta and Entra ID request shapes); Vitest `lib/scim/*.test.ts`; Playwright `e2e/enterprise/scim.spec.ts` (deactivate through SCIM: the member disappears from the other context's member list and their tab signs out) | `membership.removed` and `membership.added` from activity; `sso.changed` for token lists |
| 11 | `Commons: Data controls: message and audit retention with a daily run, and whole-workspace export (H7 FR-70 to FR-75)` | `server/data/retention.service.ts`, `workspace-export.ts`, `data-controls.router.ts`, `retentionSweep`, `exportSweep` (workspace and audit exports), EXPORT_READY planner; `app/api/exports/[exportId]/route.ts`; `components/data/*` | FR-70 to FR-75 | `data.integration.test.mjs`; Vitest components; Playwright `e2e/enterprise/data.spec.ts` (shorten retention: the banner appears in another manager's context; start an export with local storage and download it) | `data.changed` (w); conversations through `conversation.changed` after a run |
| 12 | `Commons: Enterprise: export, erasure, landing pages, accessibility and canvas boards (H7 FR-79, FR-80)` | `account.service.ts` export and erasure for H7 data; leave and removal tests for team and guest clean-up; `app/(marketing)/features`, `security`, `roadmap` (H7 shipped), `changelog` at release; `e2e/a11y.spec.ts` additions; `docs/how-to-do-devops.md` (`SECRETS_ENCRYPTION_KEY`, the enterprise sweep, Okta setup, SCIM, retention cautions); `docs/DEVELOPMENT.md` (the stand-in issuer, the webhook receiver, testing the API locally); `CLAUDE.md` or `.claude/` notes on the membership scan rule; canvas Built boards (Teams, team page, Permissions, Guests and guest home, Audit log, API tokens, Webhooks and deliveries, Imports, Domains and SSO, SCIM, Data; desktop, tablet, phone × light and dark) | FR-79, FR-80, NFR-5 | `account.integration.test.mjs`, `leave-workspace.integration.test.mjs`; Vitest features, security, developers and roadmap tests; a11y spec | Export and erasure emit the existing `profile.changed` and `membership.removed` notices |
| 13 | `Commons: Security: the owner can require two-step sign-in (H7 FR-81 to FR-87)` | migration `20270108_require_two_step`; `server/two-step/*`; `components/two-step/*` | FR-81 to FR-87 | as the test plan | `twostep.changed` |

## January list

Refinements deliberately left out so H7 fits the deadline:

- SAML 2.0 single sign-on (with `@node-saml/node-saml`), and a second tested OIDC provider (Microsoft Entra ID, then Google Workspace).
- SCIM Groups mapped to Commons teams; SCIM `PATCH` for multi-valued emails; `etag` support.
- Organizations above workspaces: shared domains, SSO, SCIM, policy and audit across workspaces; billing, seats and invoices (with Vercel Pro).
- Page access by team (team editors on locked pages, private pages shared with a team), team-scoped grants for more capabilities than finalize (for example "propose decisions of type Technical"), and per-decision-type finalize rights.
- Guest search over granted items, guest access to discussions and subpages, guest invite links with domain restrictions.
- A tamper-evident hash chain over admin events with a "Verify log" button; streaming the audit log to an external store (S3-compatible, syslog); permission denials as admin events.
- More API writes (pages, channels and messages, tasks, decision finalize with authority), API webhooks for H6 events, an official JavaScript client.
- Faster webhook retries through QStash, webhook filters by team, replay of a time range.
- Slack and Confluence imports; images and files in Notion and Markdown imports (into R2); importing Notion comments.
- Legal hold, retention for discussions with decision-safe rules, export of private conversations with notice for compliance.
- IP allow-lists, session length and idle timeout policies, device management, a `SECRETS_ENCRYPTION_KEY` rotation command.
- Admin analytics (decisions per team, time to decide, authority mix) on top of the audit data.
