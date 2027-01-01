-- Enterprise (H7 TDD, Data model). Additive only: new enums and enum values,
-- new columns (nullable or with defaults), new tables, indexes, CHECKs on the
-- new columns and tables, and the invite role CHECK widened to allow GUEST
-- (NFR-1). No backfill: no policy rows (every capability keeps its default,
-- which equals the permission matrix before H7), no teams, no guests, no
-- tokens, endpoints, connections or exports; ActivityEvent.via stays null on
-- old rows and reads as APP. Existing rows read unchanged.
--
-- The enum values added to existing types (GUEST, SSO, SSO_LINKED, the five
-- notification types, the seven activity kinds, TEAM and IMPORT) are not used
-- as enum values by any statement here: PostgreSQL refuses a new value in the
-- transaction that adds it, so the CHECKs that name GUEST compare as text.

-- CreateEnum
CREATE TYPE "Capability" AS ENUM ('CREATE_DISCUSSION', 'PROPOSE_DECISION', 'FINALIZE_DECISION', 'CREATE_CHANNEL', 'CREATE_PAGE', 'INVITE_MEMBERS', 'INVITE_GUESTS', 'MANAGE_TEAMS', 'USE_API', 'VIEW_AUDIT_LOG', 'MANAGE_INTEGRATIONS', 'IMPORT_DATA', 'EXPORT_WORKSPACE');

-- CreateEnum
CREATE TYPE "CapabilityRole" AS ENUM ('MEMBER', 'ADMIN', 'OWNER', 'NOBODY');

-- CreateEnum
CREATE TYPE "GrantScope" AS ENUM ('ALL', 'TEAM_OWN');

-- CreateEnum
CREATE TYPE "GuestGrantKind" AS ENUM ('CHANNEL', 'PAGE', 'DECISION');

-- CreateEnum
CREATE TYPE "GuestAccess" AS ENUM ('READ', 'COMMENT', 'PARTICIPATE');

-- CreateEnum
CREATE TYPE "ActionVia" AS ENUM ('APP', 'API', 'SCIM', 'IMPORT', 'AUTOMATION', 'SYSTEM');

-- CreateEnum
CREATE TYPE "AuditActorType" AS ENUM ('USER', 'API_TOKEN', 'SCIM', 'SYSTEM');

-- CreateEnum
CREATE TYPE "AuditArea" AS ENUM ('ACCESS', 'INTEGRATIONS', 'SECURITY', 'DATA');

-- CreateEnum
CREATE TYPE "AuditAction" AS ENUM ('POLICY_CHANGED', 'CAPABILITY_GRANTED', 'CAPABILITY_REVOKED', 'INVITE_CREATED', 'INVITE_REVOKED', 'GUEST_INVITED', 'GUEST_GRANT_ADDED', 'GUEST_GRANT_REMOVED', 'GUEST_EXTENDED', 'GUEST_PROMOTED', 'GUEST_REMOVED', 'API_TOKEN_CREATED', 'API_TOKEN_REVOKED', 'WEBHOOK_CREATED', 'WEBHOOK_UPDATED', 'WEBHOOK_DELETED', 'WEBHOOK_SECRET_ROTATED', 'WEBHOOK_DISABLED', 'IMPORT_STARTED', 'IMPORT_UNDONE', 'DOMAIN_ADDED', 'DOMAIN_VERIFIED', 'DOMAIN_REMOVED', 'SSO_CONFIGURED', 'SSO_TESTED', 'SSO_ENABLED', 'SSO_DISABLED', 'SSO_ENFORCED', 'SSO_SIGN_IN', 'SSO_SIGN_IN_FAILED', 'SCIM_TOKEN_CREATED', 'SCIM_TOKEN_REVOKED', 'SCIM_USER_CREATED', 'SCIM_USER_UPDATED', 'SCIM_USER_DEACTIVATED', 'SCIM_USER_REACTIVATED', 'RETENTION_CHANGED', 'RETENTION_RUN', 'WORKSPACE_EXPORTED', 'AUDIT_EXPORTED');

-- CreateEnum
CREATE TYPE "ApiTokenKind" AS ENUM ('PERSONAL', 'WORKSPACE', 'SCIM');

-- CreateEnum
CREATE TYPE "WebhookDeliveryStatus" AS ENUM ('PENDING', 'DELIVERED', 'FAILED');

-- CreateEnum
CREATE TYPE "ImportKind" AS ENUM ('MARKDOWN', 'CSV_DATABASE', 'CSV_TASKS', 'NOTION');

-- CreateEnum
CREATE TYPE "ImportStatus" AS ENUM ('RUNNING', 'COMPLETED', 'CANCELLED', 'UNDONE');

-- CreateEnum
CREATE TYPE "ExportKind" AS ENUM ('WORKSPACE', 'AUDIT');

-- CreateEnum
CREATE TYPE "ExportStatus" AS ENUM ('QUEUED', 'BUILDING', 'READY', 'FAILED', 'EXPIRED');

-- AlterEnum
ALTER TYPE "WorkspaceRole" ADD VALUE 'GUEST';

-- AlterEnum

ALTER TYPE "NotificationType" ADD VALUE 'TEAM_ADDED';
ALTER TYPE "NotificationType" ADD VALUE 'GUEST_EXPIRING';
ALTER TYPE "NotificationType" ADD VALUE 'WEBHOOK_DISABLED';
ALTER TYPE "NotificationType" ADD VALUE 'EXPORT_READY';
ALTER TYPE "NotificationType" ADD VALUE 'IMPORT_FINISHED';

-- AlterEnum

ALTER TYPE "ActivityKind" ADD VALUE 'TEAM_CREATED';
ALTER TYPE "ActivityKind" ADD VALUE 'TEAM_UPDATED';
ALTER TYPE "ActivityKind" ADD VALUE 'TEAM_ARCHIVED';
ALTER TYPE "ActivityKind" ADD VALUE 'TEAM_RESTORED';
ALTER TYPE "ActivityKind" ADD VALUE 'TEAM_MEMBERS_CHANGED';
ALTER TYPE "ActivityKind" ADD VALUE 'IMPORT_COMPLETED';
ALTER TYPE "ActivityKind" ADD VALUE 'IMPORT_UNDONE';

-- AlterEnum

ALTER TYPE "ActivitySubjectType" ADD VALUE 'TEAM';
ALTER TYPE "ActivitySubjectType" ADD VALUE 'IMPORT';

-- AlterEnum
ALTER TYPE "SecurityEventKind" ADD VALUE 'SSO_LINKED';

-- AlterEnum
ALTER TYPE "SignInMethod" ADD VALUE 'SSO';

-- AlterTable
ALTER TABLE "User" ADD COLUMN     "managedByWorkspaceId" TEXT;

-- AlterTable
ALTER TABLE "Workspace" ADD COLUMN     "auditRetentionDays" INTEGER NOT NULL DEFAULT 365,
ADD COLUMN     "messageRetentionDays" INTEGER,
ADD COLUMN     "retentionRunAt" TIMESTAMP(3),
ADD COLUMN     "retentionStartsAt" TIMESTAMP(3),
ADD COLUMN     "ssoEnabled" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "ssoRequired" BOOLEAN NOT NULL DEFAULT false;

-- AlterTable
ALTER TABLE "Discussion" ADD COLUMN     "createdVia" "ActionVia";

-- AlterTable
ALTER TABLE "Comment" ADD COLUMN     "createdVia" "ActionVia";

-- AlterTable
ALTER TABLE "WorkspaceMember" ADD COLUMN     "guestExpiresAt" TIMESTAMP(3),
ADD COLUMN     "guestExpiryNotifiedAt" TIMESTAMP(3),
ADD COLUMN     "guestInvitedById" TEXT;

-- AlterTable
ALTER TABLE "Decision" ADD COLUMN     "createdVia" "ActionVia",
ADD COLUMN     "finalizedAuthority" TEXT,
ADD COLUMN     "teamId" TEXT;

-- AlterTable
ALTER TABLE "ActivityEvent" ADD COLUMN     "via" "ActionVia",
ADD COLUMN     "viaLabel" TEXT,
ADD COLUMN     "viaRef" TEXT;

-- AlterTable
ALTER TABLE "WorkspaceInvite" ADD COLUMN     "email" TEXT,
ADD COLUMN     "guestExpiresAt" TIMESTAMP(3),
ADD COLUMN     "guestGrants" JSONB;

-- AlterTable
ALTER TABLE "UserSession" ADD COLUMN     "ssoWorkspaceId" TEXT;

-- AlterTable
ALTER TABLE "ConversationMember" ADD COLUMN     "viaTeamId" TEXT;

-- AlterTable
ALTER TABLE "Page" ADD COLUMN     "importJobId" TEXT;

-- AlterTable
ALTER TABLE "Task" ADD COLUMN     "importJobId" TEXT,
ADD COLUMN     "teamId" TEXT;

-- CreateTable
CREATE TABLE "Team" (
    "id" TEXT NOT NULL,
    "workspaceId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "handle" TEXT NOT NULL,
    "description" TEXT,
    "archivedAt" TIMESTAMP(3),
    "createdById" TEXT,
    "createdByLabel" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "Team_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "TeamMember" (
    "teamId" TEXT NOT NULL,
    "workspaceId" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "isLead" BOOLEAN NOT NULL DEFAULT false,
    "addedById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "TeamMember_pkey" PRIMARY KEY ("teamId","userId")
);

-- CreateTable
CREATE TABLE "ConversationTeam" (
    "conversationId" TEXT NOT NULL,
    "teamId" TEXT NOT NULL,
    "workspaceId" TEXT NOT NULL,
    "addedById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ConversationTeam_pkey" PRIMARY KEY ("conversationId","teamId")
);

-- CreateTable
CREATE TABLE "CapabilityPolicy" (
    "workspaceId" TEXT NOT NULL,
    "capability" "Capability" NOT NULL,
    "lowestRole" "CapabilityRole" NOT NULL,
    "updatedById" TEXT,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "CapabilityPolicy_pkey" PRIMARY KEY ("workspaceId","capability")
);

-- CreateTable
CREATE TABLE "CapabilityGrant" (
    "id" TEXT NOT NULL,
    "workspaceId" TEXT NOT NULL,
    "capability" "Capability" NOT NULL,
    "teamId" TEXT,
    "userId" TEXT,
    "scope" "GrantScope" NOT NULL DEFAULT 'ALL',
    "createdById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "CapabilityGrant_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "GuestGrant" (
    "id" TEXT NOT NULL,
    "workspaceId" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "kind" "GuestGrantKind" NOT NULL,
    "conversationId" TEXT,
    "pageId" TEXT,
    "decisionId" TEXT,
    "access" "GuestAccess" NOT NULL,
    "grantedById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "GuestGrant_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "AuditEvent" (
    "id" TEXT NOT NULL,
    "workspaceId" TEXT NOT NULL,
    "actorType" "AuditActorType" NOT NULL,
    "actorUserId" TEXT,
    "actorLabel" TEXT NOT NULL,
    "actorRole" "WorkspaceRole",
    "via" "ActionVia" NOT NULL DEFAULT 'APP',
    "viaRef" TEXT,
    "viaLabel" TEXT,
    "area" "AuditArea" NOT NULL,
    "action" "AuditAction" NOT NULL,
    "targetType" TEXT NOT NULL,
    "targetId" TEXT,
    "targetLabel" TEXT,
    "details" JSONB,
    "ip" TEXT,
    "device" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "AuditEvent_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ApiToken" (
    "id" TEXT NOT NULL,
    "kind" "ApiTokenKind" NOT NULL,
    "name" TEXT NOT NULL,
    "userId" TEXT,
    "workspaceId" TEXT,
    "allWorkspaces" BOOLEAN NOT NULL DEFAULT false,
    "workspaceIds" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "scopes" TEXT[],
    "secretHash" TEXT NOT NULL,
    "lastFour" TEXT NOT NULL,
    "expiresAt" TIMESTAMP(3),
    "lastUsedAt" TIMESTAMP(3),
    "revokedAt" TIMESTAMP(3),
    "revokedById" TEXT,
    "createdById" TEXT,
    "createdByLabel" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ApiToken_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ApiTokenBlock" (
    "tokenId" TEXT NOT NULL,
    "workspaceId" TEXT NOT NULL,
    "blockedById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ApiTokenBlock_pkey" PRIMARY KEY ("tokenId","workspaceId")
);

-- CreateTable
CREATE TABLE "WebhookEndpoint" (
    "id" TEXT NOT NULL,
    "workspaceId" TEXT NOT NULL,
    "url" TEXT NOT NULL,
    "description" TEXT,
    "events" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "secretSealed" TEXT NOT NULL,
    "previousSecretSealed" TEXT,
    "previousSecretUntil" TIMESTAMP(3),
    "enabled" BOOLEAN NOT NULL DEFAULT true,
    "disabledAt" TIMESTAMP(3),
    "disabledReason" TEXT,
    "failingSince" TIMESTAMP(3),
    "consecutiveFailures" INTEGER NOT NULL DEFAULT 0,
    "createdById" TEXT,
    "createdByLabel" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "WebhookEndpoint_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "WebhookEvent" (
    "id" TEXT NOT NULL,
    "workspaceId" TEXT NOT NULL,
    "type" TEXT NOT NULL,
    "payload" JSONB NOT NULL,
    "activityEventId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "WebhookEvent_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "WebhookDelivery" (
    "id" TEXT NOT NULL,
    "endpointId" TEXT NOT NULL,
    "eventId" TEXT NOT NULL,
    "status" "WebhookDeliveryStatus" NOT NULL DEFAULT 'PENDING',
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "nextAttemptAt" TIMESTAMP(3),
    "lastStatusCode" INTEGER,
    "lastDurationMs" INTEGER,
    "lastError" TEXT,
    "lastResponse" JSONB,
    "deliveredAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "WebhookDelivery_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ImportJob" (
    "id" TEXT NOT NULL,
    "workspaceId" TEXT NOT NULL,
    "kind" "ImportKind" NOT NULL,
    "name" TEXT NOT NULL,
    "status" "ImportStatus" NOT NULL DEFAULT 'RUNNING',
    "parentPageId" TEXT,
    "expected" JSONB NOT NULL,
    "created" JSONB NOT NULL DEFAULT '{}',
    "warnings" JSONB NOT NULL DEFAULT '[]',
    "lastBatch" INTEGER NOT NULL DEFAULT 0,
    "createdById" TEXT,
    "createdByLabel" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "completedAt" TIMESTAMP(3),
    "undoneAt" TIMESTAMP(3),

    CONSTRAINT "ImportJob_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ImportItem" (
    "jobId" TEXT NOT NULL,
    "sourceKey" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "refId" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ImportItem_pkey" PRIMARY KEY ("jobId","sourceKey")
);

-- CreateTable
CREATE TABLE "WorkspaceDomain" (
    "id" TEXT NOT NULL,
    "workspaceId" TEXT NOT NULL,
    "domain" TEXT NOT NULL,
    "token" TEXT NOT NULL,
    "verifiedAt" TIMESTAMP(3),
    "lastCheckedAt" TIMESTAMP(3),
    "checkUntil" TIMESTAMP(3) NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "WorkspaceDomain_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "SsoConnection" (
    "workspaceId" TEXT NOT NULL,
    "issuer" TEXT NOT NULL,
    "clientId" TEXT NOT NULL,
    "clientSecretSealed" TEXT NOT NULL,
    "jitEnabled" BOOLEAN NOT NULL DEFAULT true,
    "testedAt" TIMESTAMP(3),
    "testedById" TEXT,
    "testedEmail" TEXT,
    "configuredById" TEXT,
    "configuredAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "SsoConnection_pkey" PRIMARY KEY ("workspaceId")
);

-- CreateTable
CREATE TABLE "SsoIdentity" (
    "id" TEXT NOT NULL,
    "workspaceId" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "issuer" TEXT NOT NULL,
    "subject" TEXT NOT NULL,
    "email" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "lastSignInAt" TIMESTAMP(3),

    CONSTRAINT "SsoIdentity_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ScimIdentity" (
    "id" TEXT NOT NULL,
    "workspaceId" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "externalId" TEXT,
    "userName" TEXT NOT NULL,
    "givenName" TEXT,
    "familyName" TEXT,
    "displayName" TEXT,
    "active" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ScimIdentity_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "WorkspaceExport" (
    "id" TEXT NOT NULL,
    "workspaceId" TEXT NOT NULL,
    "kind" "ExportKind" NOT NULL,
    "status" "ExportStatus" NOT NULL DEFAULT 'QUEUED',
    "filters" JSONB,
    "requestedById" TEXT,
    "requestedByLabel" TEXT NOT NULL,
    "storageKey" TEXT,
    "sizeBytes" INTEGER,
    "error" TEXT,
    "expiresAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "completedAt" TIMESTAMP(3),

    CONSTRAINT "WorkspaceExport_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "Team_workspaceId_archivedAt_idx" ON "Team"("workspaceId", "archivedAt");

-- CreateIndex
CREATE UNIQUE INDEX "Team_workspaceId_handle_key" ON "Team"("workspaceId", "handle");

-- CreateIndex
CREATE UNIQUE INDEX "Team_workspaceId_id_key" ON "Team"("workspaceId", "id");

-- CreateIndex
CREATE INDEX "TeamMember_workspaceId_userId_idx" ON "TeamMember"("workspaceId", "userId");

-- CreateIndex
CREATE INDEX "ConversationTeam_teamId_idx" ON "ConversationTeam"("teamId");

-- CreateIndex
CREATE INDEX "CapabilityGrant_workspaceId_capability_idx" ON "CapabilityGrant"("workspaceId", "capability");

-- CreateIndex
CREATE INDEX "CapabilityGrant_teamId_idx" ON "CapabilityGrant"("teamId");

-- CreateIndex
CREATE INDEX "CapabilityGrant_workspaceId_userId_idx" ON "CapabilityGrant"("workspaceId", "userId");

-- CreateIndex
CREATE INDEX "GuestGrant_workspaceId_userId_idx" ON "GuestGrant"("workspaceId", "userId");

-- CreateIndex
CREATE INDEX "GuestGrant_conversationId_idx" ON "GuestGrant"("conversationId");

-- CreateIndex
CREATE INDEX "GuestGrant_pageId_idx" ON "GuestGrant"("pageId");

-- CreateIndex
CREATE INDEX "GuestGrant_decisionId_idx" ON "GuestGrant"("decisionId");

-- CreateIndex
CREATE UNIQUE INDEX "GuestGrant_userId_conversationId_key" ON "GuestGrant"("userId", "conversationId");

-- CreateIndex
CREATE UNIQUE INDEX "GuestGrant_userId_pageId_key" ON "GuestGrant"("userId", "pageId");

-- CreateIndex
CREATE UNIQUE INDEX "GuestGrant_userId_decisionId_key" ON "GuestGrant"("userId", "decisionId");

-- CreateIndex
CREATE INDEX "AuditEvent_workspaceId_createdAt_id_idx" ON "AuditEvent"("workspaceId", "createdAt" DESC, "id" DESC);

-- CreateIndex
CREATE INDEX "AuditEvent_workspaceId_action_createdAt_idx" ON "AuditEvent"("workspaceId", "action", "createdAt" DESC);

-- CreateIndex
CREATE INDEX "AuditEvent_workspaceId_actorUserId_createdAt_idx" ON "AuditEvent"("workspaceId", "actorUserId", "createdAt" DESC);

-- CreateIndex
CREATE INDEX "AuditEvent_createdAt_idx" ON "AuditEvent"("createdAt");

-- CreateIndex
CREATE INDEX "AuditEvent_actorUserId_idx" ON "AuditEvent"("actorUserId");

-- CreateIndex
CREATE INDEX "ApiToken_userId_revokedAt_idx" ON "ApiToken"("userId", "revokedAt");

-- CreateIndex
CREATE INDEX "ApiToken_workspaceId_kind_revokedAt_idx" ON "ApiToken"("workspaceId", "kind", "revokedAt");

-- CreateIndex
CREATE INDEX "ApiTokenBlock_workspaceId_idx" ON "ApiTokenBlock"("workspaceId");

-- CreateIndex
CREATE INDEX "WebhookEndpoint_workspaceId_enabled_idx" ON "WebhookEndpoint"("workspaceId", "enabled");

-- CreateIndex
CREATE INDEX "WebhookEvent_workspaceId_createdAt_idx" ON "WebhookEvent"("workspaceId", "createdAt");

-- CreateIndex
CREATE INDEX "WebhookEvent_createdAt_idx" ON "WebhookEvent"("createdAt");

-- CreateIndex
CREATE INDEX "WebhookDelivery_status_nextAttemptAt_idx" ON "WebhookDelivery"("status", "nextAttemptAt");

-- CreateIndex
CREATE INDEX "WebhookDelivery_endpointId_createdAt_idx" ON "WebhookDelivery"("endpointId", "createdAt" DESC);

-- CreateIndex
CREATE INDEX "WebhookDelivery_eventId_idx" ON "WebhookDelivery"("eventId");

-- CreateIndex
CREATE INDEX "WebhookDelivery_createdAt_idx" ON "WebhookDelivery"("createdAt");

-- CreateIndex
CREATE INDEX "ImportJob_workspaceId_createdAt_idx" ON "ImportJob"("workspaceId", "createdAt" DESC);

-- CreateIndex
CREATE INDEX "ImportJob_status_createdAt_idx" ON "ImportJob"("status", "createdAt");

-- CreateIndex
CREATE INDEX "WorkspaceDomain_domain_idx" ON "WorkspaceDomain"("domain");

-- CreateIndex
CREATE UNIQUE INDEX "WorkspaceDomain_workspaceId_domain_key" ON "WorkspaceDomain"("workspaceId", "domain");

-- CreateIndex
CREATE UNIQUE INDEX "SsoIdentity_issuer_subject_key" ON "SsoIdentity"("issuer", "subject");

-- CreateIndex
CREATE UNIQUE INDEX "SsoIdentity_workspaceId_userId_key" ON "SsoIdentity"("workspaceId", "userId");

-- CreateIndex
CREATE INDEX "ScimIdentity_userId_idx" ON "ScimIdentity"("userId");

-- CreateIndex
CREATE UNIQUE INDEX "ScimIdentity_workspaceId_userId_key" ON "ScimIdentity"("workspaceId", "userId");

-- CreateIndex
CREATE UNIQUE INDEX "ScimIdentity_workspaceId_externalId_key" ON "ScimIdentity"("workspaceId", "externalId");

-- CreateIndex
CREATE UNIQUE INDEX "ScimIdentity_workspaceId_userName_key" ON "ScimIdentity"("workspaceId", "userName");

-- CreateIndex
CREATE INDEX "WorkspaceExport_workspaceId_createdAt_idx" ON "WorkspaceExport"("workspaceId", "createdAt" DESC);

-- CreateIndex
CREATE INDEX "WorkspaceExport_status_idx" ON "WorkspaceExport"("status");

-- CreateIndex
CREATE INDEX "Decision_workspaceId_teamId_idx" ON "Decision"("workspaceId", "teamId");

-- CreateIndex
CREATE INDEX "ActivityEvent_workspaceId_actorUserId_createdAt_idx" ON "ActivityEvent"("workspaceId", "actorUserId", "createdAt" DESC);

-- CreateIndex
CREATE INDEX "Task_workspaceId_teamId_idx" ON "Task"("workspaceId", "teamId");

-- AddForeignKey
ALTER TABLE "User" ADD CONSTRAINT "User_managedByWorkspaceId_fkey" FOREIGN KEY ("managedByWorkspaceId") REFERENCES "Workspace"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Decision" ADD CONSTRAINT "Decision_teamId_fkey" FOREIGN KEY ("teamId") REFERENCES "Team"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Task" ADD CONSTRAINT "Task_teamId_fkey" FOREIGN KEY ("teamId") REFERENCES "Team"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Team" ADD CONSTRAINT "Team_workspaceId_fkey" FOREIGN KEY ("workspaceId") REFERENCES "Workspace"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "TeamMember" ADD CONSTRAINT "TeamMember_workspaceId_teamId_fkey" FOREIGN KEY ("workspaceId", "teamId") REFERENCES "Team"("workspaceId", "id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "TeamMember" ADD CONSTRAINT "TeamMember_workspaceId_userId_fkey" FOREIGN KEY ("workspaceId", "userId") REFERENCES "WorkspaceMember"("workspaceId", "userId") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ConversationTeam" ADD CONSTRAINT "ConversationTeam_workspaceId_teamId_fkey" FOREIGN KEY ("workspaceId", "teamId") REFERENCES "Team"("workspaceId", "id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ConversationTeam" ADD CONSTRAINT "ConversationTeam_workspaceId_conversationId_fkey" FOREIGN KEY ("workspaceId", "conversationId") REFERENCES "Conversation"("workspaceId", "id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CapabilityPolicy" ADD CONSTRAINT "CapabilityPolicy_workspaceId_fkey" FOREIGN KEY ("workspaceId") REFERENCES "Workspace"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CapabilityGrant" ADD CONSTRAINT "CapabilityGrant_workspaceId_fkey" FOREIGN KEY ("workspaceId") REFERENCES "Workspace"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CapabilityGrant" ADD CONSTRAINT "CapabilityGrant_teamId_fkey" FOREIGN KEY ("teamId") REFERENCES "Team"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CapabilityGrant" ADD CONSTRAINT "CapabilityGrant_workspaceId_userId_fkey" FOREIGN KEY ("workspaceId", "userId") REFERENCES "WorkspaceMember"("workspaceId", "userId") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "GuestGrant" ADD CONSTRAINT "GuestGrant_workspaceId_userId_fkey" FOREIGN KEY ("workspaceId", "userId") REFERENCES "WorkspaceMember"("workspaceId", "userId") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "GuestGrant" ADD CONSTRAINT "GuestGrant_workspaceId_fkey" FOREIGN KEY ("workspaceId") REFERENCES "Workspace"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "GuestGrant" ADD CONSTRAINT "GuestGrant_conversationId_fkey" FOREIGN KEY ("conversationId") REFERENCES "Conversation"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "GuestGrant" ADD CONSTRAINT "GuestGrant_pageId_fkey" FOREIGN KEY ("pageId") REFERENCES "Page"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "GuestGrant" ADD CONSTRAINT "GuestGrant_decisionId_fkey" FOREIGN KEY ("decisionId") REFERENCES "Decision"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AuditEvent" ADD CONSTRAINT "AuditEvent_workspaceId_fkey" FOREIGN KEY ("workspaceId") REFERENCES "Workspace"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AuditEvent" ADD CONSTRAINT "AuditEvent_actorUserId_fkey" FOREIGN KEY ("actorUserId") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ApiToken" ADD CONSTRAINT "ApiToken_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ApiToken" ADD CONSTRAINT "ApiToken_workspaceId_fkey" FOREIGN KEY ("workspaceId") REFERENCES "Workspace"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ApiTokenBlock" ADD CONSTRAINT "ApiTokenBlock_tokenId_fkey" FOREIGN KEY ("tokenId") REFERENCES "ApiToken"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ApiTokenBlock" ADD CONSTRAINT "ApiTokenBlock_workspaceId_fkey" FOREIGN KEY ("workspaceId") REFERENCES "Workspace"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "WebhookEndpoint" ADD CONSTRAINT "WebhookEndpoint_workspaceId_fkey" FOREIGN KEY ("workspaceId") REFERENCES "Workspace"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "WebhookEvent" ADD CONSTRAINT "WebhookEvent_workspaceId_fkey" FOREIGN KEY ("workspaceId") REFERENCES "Workspace"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "WebhookDelivery" ADD CONSTRAINT "WebhookDelivery_endpointId_fkey" FOREIGN KEY ("endpointId") REFERENCES "WebhookEndpoint"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "WebhookDelivery" ADD CONSTRAINT "WebhookDelivery_eventId_fkey" FOREIGN KEY ("eventId") REFERENCES "WebhookEvent"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ImportJob" ADD CONSTRAINT "ImportJob_workspaceId_fkey" FOREIGN KEY ("workspaceId") REFERENCES "Workspace"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ImportItem" ADD CONSTRAINT "ImportItem_jobId_fkey" FOREIGN KEY ("jobId") REFERENCES "ImportJob"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "WorkspaceDomain" ADD CONSTRAINT "WorkspaceDomain_workspaceId_fkey" FOREIGN KEY ("workspaceId") REFERENCES "Workspace"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SsoConnection" ADD CONSTRAINT "SsoConnection_workspaceId_fkey" FOREIGN KEY ("workspaceId") REFERENCES "Workspace"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SsoIdentity" ADD CONSTRAINT "SsoIdentity_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SsoIdentity" ADD CONSTRAINT "SsoIdentity_workspaceId_fkey" FOREIGN KEY ("workspaceId") REFERENCES "Workspace"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ScimIdentity" ADD CONSTRAINT "ScimIdentity_workspaceId_fkey" FOREIGN KEY ("workspaceId") REFERENCES "Workspace"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ScimIdentity" ADD CONSTRAINT "ScimIdentity_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "WorkspaceExport" ADD CONSTRAINT "WorkspaceExport_workspaceId_fkey" FOREIGN KEY ("workspaceId") REFERENCES "Workspace"("id") ON DELETE CASCADE ON UPDATE CASCADE;


-- ---------------------------------------------------------------------------
-- Hand-written (H7 TDD, Data model): CHECKs, partial unique indexes and
-- partial indexes Prisma cannot express. Comparisons with the new GUEST value
-- of the existing WorkspaceRole type cast to text, because PostgreSQL refuses
-- a new enum value in the transaction that adds it.
-- ---------------------------------------------------------------------------

-- Teams (FR-7): name 1 to 60, handle 2 to 30 of a-z 0-9 - _.
ALTER TABLE "Team" ADD CONSTRAINT "Team_name_check" CHECK (char_length("name") BETWEEN 1 AND 60);
ALTER TABLE "Team" ADD CONSTRAINT "Team_handle_check" CHECK ("handle" ~ '^[a-z0-9_-]{2,30}$');
ALTER TABLE "Team" ADD CONSTRAINT "Team_description_check" CHECK ("description" IS NULL OR char_length("description") <= 280);

-- Grants (FR-16): a team or a person, never both; TEAM_OWN only on a
-- FINALIZE_DECISION team grant; one grant per capability and target.
ALTER TABLE "CapabilityGrant" ADD CONSTRAINT "CapabilityGrant_target_check" CHECK (("teamId" IS NULL) <> ("userId" IS NULL));
ALTER TABLE "CapabilityGrant" ADD CONSTRAINT "CapabilityGrant_scope_check" CHECK ("scope" = 'ALL' OR ("capability" = 'FINALIZE_DECISION' AND "teamId" IS NOT NULL));
CREATE UNIQUE INDEX "CapabilityGrant_team_key" ON "CapabilityGrant"("workspaceId", "capability", "teamId", "scope") WHERE "teamId" IS NOT NULL;
CREATE UNIQUE INDEX "CapabilityGrant_user_key" ON "CapabilityGrant"("workspaceId", "capability", "userId") WHERE "userId" IS NOT NULL;

-- A lowest role of NOBODY only for USE_API (FRD, Capabilities).
ALTER TABLE "CapabilityPolicy" ADD CONSTRAINT "CapabilityPolicy_nobody_check" CHECK ("lowestRole" <> 'NOBODY' OR "capability" = 'USE_API');

-- Guest grants (FR-20): exactly one target, matching the kind, with the
-- access allowed for it (channel and decision: PARTICIPATE; page: READ or COMMENT).
ALTER TABLE "GuestGrant" ADD CONSTRAINT "GuestGrant_target_check" CHECK (
  ("kind" = 'CHANNEL' AND "conversationId" IS NOT NULL AND "pageId" IS NULL AND "decisionId" IS NULL AND "access" = 'PARTICIPATE')
  OR ("kind" = 'PAGE' AND "pageId" IS NOT NULL AND "conversationId" IS NULL AND "decisionId" IS NULL AND "access" IN ('READ', 'COMMENT'))
  OR ("kind" = 'DECISION' AND "decisionId" IS NOT NULL AND "conversationId" IS NULL AND "pageId" IS NULL AND "access" = 'PARTICIPATE')
);

-- Only guests have an end date (FR-25).
ALTER TABLE "WorkspaceMember" ADD CONSTRAINT "WorkspaceMember_guest_expiry_check" CHECK ("guestExpiresAt" IS NULL OR "role"::text = 'GUEST');

-- Invite links may now carry role GUEST (FR-21); grants and an end date only on guest invites.
ALTER TABLE "WorkspaceInvite" DROP CONSTRAINT "WorkspaceInvite_role_check";
ALTER TABLE "WorkspaceInvite" ADD CONSTRAINT "WorkspaceInvite_role_check" CHECK ("role"::text IN ('MEMBER', 'ADMIN', 'GUEST'));
ALTER TABLE "WorkspaceInvite" ADD CONSTRAINT "WorkspaceInvite_guest_check" CHECK (("guestGrants" IS NULL AND "guestExpiresAt" IS NULL) OR "role"::text = 'GUEST');

-- Retention and SSO settings (FR-62, FR-70, FR-73).
ALTER TABLE "Workspace" ADD CONSTRAINT "Workspace_message_retention_check" CHECK ("messageRetentionDays" IS NULL OR "messageRetentionDays" IN (30, 90, 365, 730));
ALTER TABLE "Workspace" ADD CONSTRAINT "Workspace_audit_retention_check" CHECK ("auditRetentionDays" IN (365, 730));
ALTER TABLE "Workspace" ADD CONSTRAINT "Workspace_sso_required_check" CHECK (NOT "ssoRequired" OR "ssoEnabled");

-- Tokens (FR-32, FR-33, FR-64): a personal token belongs to a person and no
-- workspace; workspace and SCIM tokens to a workspace.
ALTER TABLE "ApiToken" ADD CONSTRAINT "ApiToken_owner_check" CHECK (
  ("kind" = 'PERSONAL' AND "userId" IS NOT NULL AND "workspaceId" IS NULL)
  OR ("kind" IN ('WORKSPACE', 'SCIM') AND "workspaceId" IS NOT NULL)
);
ALTER TABLE "ApiToken" ADD CONSTRAINT "ApiToken_id_check" CHECK ("id" ~ '^[A-Za-z0-9_-]{12}$');

-- Webhooks (FR-41).
ALTER TABLE "WebhookEndpoint" ADD CONSTRAINT "WebhookEndpoint_url_check" CHECK (char_length("url") BETWEEN 1 AND 2000);
ALTER TABLE "WebhookEndpoint" ADD CONSTRAINT "WebhookEndpoint_description_check" CHECK ("description" IS NULL OR char_length("description") <= 200);
ALTER TABLE "WebhookDelivery" ADD CONSTRAINT "WebhookDelivery_attempts_check" CHECK ("attempts" >= 0);

-- Domains (FR-56): the format, and one verifying workspace per domain.
ALTER TABLE "WorkspaceDomain" ADD CONSTRAINT "WorkspaceDomain_domain_check" CHECK ("domain" ~ '^[a-z0-9.-]+\.[a-z]{2,}$');
CREATE UNIQUE INDEX "WorkspaceDomain_verified_key" ON "WorkspaceDomain"("domain") WHERE "verifiedAt" IS NOT NULL;

-- Imports and team channels.
ALTER TABLE "ImportJob" ADD CONSTRAINT "ImportJob_lastBatch_check" CHECK ("lastBatch" >= 0);
CREATE INDEX "Page_importJobId_idx" ON "Page"("importJobId") WHERE "importJobId" IS NOT NULL;
CREATE INDEX "Task_importJobId_idx" ON "Task"("importJobId") WHERE "importJobId" IS NOT NULL;
CREATE INDEX "ConversationMember_viaTeamId_idx" ON "ConversationMember"("viaTeamId") WHERE "viaTeamId" IS NOT NULL;
