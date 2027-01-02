-- Work (H5 TDD, Data model). Additive only: new enums and enum values, new
-- columns with defaults or nullable, new tables and indexes, CHECKs on the new
-- tables, and one backfill: every existing decision gets its number in its
-- workspace, in creation order with ties broken by id, and each workspace's
-- decisionCounter becomes its highest number (FR-71, NFR-1). Existing rows
-- read unchanged; existing workspaces start with no tasks, and their task
-- prefix is set on the first task (FR-2).
--
-- Enum values added to existing types here are not used by any statement in
-- this migration (PostgreSQL refuses a new value in the transaction that adds
-- it). The new enum types are created, not altered, so the CHECKs and partial
-- indexes may use them.

-- CreateEnum
CREATE TYPE "TaskStatus" AS ENUM ('BACKLOG', 'TODO', 'IN_PROGRESS', 'IN_REVIEW', 'DONE', 'CANCELED');

-- CreateEnum
CREATE TYPE "TaskPriority" AS ENUM ('NONE', 'URGENT', 'HIGH', 'MEDIUM', 'LOW');

-- CreateEnum
CREATE TYPE "TaskSourceKind" AS ENUM ('FOLLOW_UP', 'ACTION_ITEM', 'MESSAGE', 'COMMENT');

-- CreateEnum
CREATE TYPE "ProjectStatus" AS ENUM ('PLANNED', 'ACTIVE', 'PAUSED', 'COMPLETED', 'CANCELED');

-- CreateEnum
CREATE TYPE "GitHubLinkKind" AS ENUM ('PULL_REQUEST', 'ISSUE', 'COMMIT');

-- CreateEnum
CREATE TYPE "GitHubLinkState" AS ENUM ('OPEN', 'DRAFT', 'MERGED', 'CLOSED', 'UNKNOWN');

-- CreateEnum
CREATE TYPE "GitHubLinkOrigin" AS ENUM ('WEBHOOK', 'MANUAL');

-- CreateEnum
CREATE TYPE "WorkEventKind" AS ENUM ('TASK_CREATED', 'TASK_STATUS_CHANGED', 'TASK_ASSIGNED', 'TASK_OVERDUE', 'DECISION_FINALIZED', 'DECISION_DELIVERED', 'DECISION_SUPERSEDED', 'PR_OPENED', 'PR_READY', 'PR_MERGED', 'PR_CLOSED', 'CYCLE_ENDED', 'LINKS_CHANGED');

-- CreateEnum
CREATE TYPE "AutomationRunOutcome" AS ENUM ('DONE', 'SKIPPED', 'FAILED');

-- AlterEnum
-- This migration adds more than one value to an enum.
-- With PostgreSQL versions 11 and earlier, this is not possible
-- in a single migration. This can be worked around by creating
-- multiple migrations, each migration adding only one value to
-- the enum.


ALTER TYPE "NotificationType" ADD VALUE 'TASK_ASSIGNED';
ALTER TYPE "NotificationType" ADD VALUE 'TASK_MENTION';
ALTER TYPE "NotificationType" ADD VALUE 'TASK_COMMENT';
ALTER TYPE "NotificationType" ADD VALUE 'TASK_DUE';
ALTER TYPE "NotificationType" ADD VALUE 'DECISION_DELIVERED';
ALTER TYPE "NotificationType" ADD VALUE 'AUTOMATION_NOTIFY';

-- AlterEnum
-- This migration adds more than one value to an enum.
-- With PostgreSQL versions 11 and earlier, this is not possible
-- in a single migration. This can be worked around by creating
-- multiple migrations, each migration adding only one value to
-- the enum.


ALTER TYPE "ActivityKind" ADD VALUE 'TASK_CREATED';
ALTER TYPE "ActivityKind" ADD VALUE 'TASK_COMPLETED';
ALTER TYPE "ActivityKind" ADD VALUE 'TASK_DELETED';
ALTER TYPE "ActivityKind" ADD VALUE 'PROJECT_CREATED';
ALTER TYPE "ActivityKind" ADD VALUE 'PROJECT_UPDATED';
ALTER TYPE "ActivityKind" ADD VALUE 'CYCLE_STARTED';
ALTER TYPE "ActivityKind" ADD VALUE 'CYCLE_COMPLETED';
ALTER TYPE "ActivityKind" ADD VALUE 'DECISION_DELIVERED';
ALTER TYPE "ActivityKind" ADD VALUE 'GITHUB_CONNECTED';
ALTER TYPE "ActivityKind" ADD VALUE 'GITHUB_DISCONNECTED';
ALTER TYPE "ActivityKind" ADD VALUE 'AUTOMATION_CREATED';
ALTER TYPE "ActivityKind" ADD VALUE 'AUTOMATION_DISABLED';

-- AlterEnum
-- This migration adds more than one value to an enum.
-- With PostgreSQL versions 11 and earlier, this is not possible
-- in a single migration. This can be worked around by creating
-- multiple migrations, each migration adding only one value to
-- the enum.


ALTER TYPE "ActivitySubjectType" ADD VALUE 'TASK';
ALTER TYPE "ActivitySubjectType" ADD VALUE 'PROJECT';
ALTER TYPE "ActivitySubjectType" ADD VALUE 'CYCLE';
ALTER TYPE "ActivitySubjectType" ADD VALUE 'INTEGRATION';
ALTER TYPE "ActivitySubjectType" ADD VALUE 'AUTOMATION';

-- AlterEnum
ALTER TYPE "SavedViewPage" ADD VALUE 'TASKS';

-- AlterTable
ALTER TABLE "Workspace" ADD COLUMN     "cycleRollover" BOOLEAN NOT NULL DEFAULT true,
ADD COLUMN     "cycleStartDay" INTEGER NOT NULL DEFAULT 1,
ADD COLUMN     "cycleTimeZone" TEXT,
ADD COLUMN     "cycleWeeks" INTEGER NOT NULL DEFAULT 2,
ADD COLUMN     "cyclesEnabled" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "decisionCounter" INTEGER NOT NULL DEFAULT 0,
ADD COLUMN     "taskCounter" INTEGER NOT NULL DEFAULT 0,
ADD COLUMN     "taskPrefix" TEXT,
ADD COLUMN     "taskPrefixAliases" TEXT[] DEFAULT ARRAY[]::TEXT[];

-- AlterTable
ALTER TABLE "Notification" ADD COLUMN     "taskId" TEXT;

-- AlterTable
ALTER TABLE "Decision" ADD COLUMN     "deliveredAt" TIMESTAMP(3),
ADD COLUMN     "number" INTEGER;

-- AlterTable
ALTER TABLE "UserPreference" ADD COLUMN     "dismissedKeys" TEXT[] DEFAULT ARRAY[]::TEXT[];

-- AlterTable
ALTER TABLE "PageTask" ADD COLUMN     "taskId" TEXT;

-- CreateTable
CREATE TABLE "Task" (
    "id" TEXT NOT NULL,
    "workspaceId" TEXT NOT NULL,
    "number" INTEGER NOT NULL,
    "title" TEXT NOT NULL,
    "description" TEXT NOT NULL DEFAULT '',
    "status" "TaskStatus" NOT NULL DEFAULT 'TODO',
    "priority" "TaskPriority" NOT NULL DEFAULT 'NONE',
    "estimate" INTEGER,
    "position" TEXT NOT NULL,
    "assigneeId" TEXT,
    "createdById" TEXT,
    "createdByLabel" TEXT NOT NULL,
    "createdByRuleId" TEXT,
    "dueOn" TIMESTAMP(3),
    "dueNotifiedFor" TIMESTAMP(3),
    "overdueEventFor" TIMESTAMP(3),
    "decisionId" TEXT,
    "projectId" TEXT,
    "cycleId" TEXT,
    "sourceKind" "TaskSourceKind",
    "sourceQuote" TEXT,
    "sourcePageId" TEXT,
    "sourcePageBlockId" TEXT,
    "sourceMessageId" TEXT,
    "sourceConversationId" TEXT,
    "sourceCommentId" TEXT,
    "idempotencyKey" TEXT,
    "startedAt" TIMESTAMP(3),
    "completedAt" TIMESTAMP(3),
    "canceledAt" TIMESTAMP(3),
    "addedToCycleAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    -- Full-text search (H5 FR-13): title at weight A, description at weight
    -- B, with the same 'simple' configuration as the other vectors.
    "searchVector" tsvector GENERATED ALWAYS AS (
        setweight(to_tsvector('simple', coalesce("title", '')), 'A')
        || setweight(to_tsvector('simple', left(coalesce("description", ''), 20000)), 'B')
    ) STORED,

    CONSTRAINT "Task_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "TaskComment" (
    "id" TEXT NOT NULL,
    "workspaceId" TEXT NOT NULL,
    "taskId" TEXT NOT NULL,
    "authorId" TEXT,
    "authorLabel" TEXT NOT NULL,
    "authorRuleId" TEXT,
    "body" TEXT NOT NULL,
    "editedAt" TIMESTAMP(3),
    "deletedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "TaskComment_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "TaskEvent" (
    "id" TEXT NOT NULL,
    "workspaceId" TEXT NOT NULL,
    "taskId" TEXT NOT NULL,
    "actorId" TEXT,
    "actorLabel" TEXT NOT NULL,
    "ruleId" TEXT,
    "field" TEXT NOT NULL,
    "fromValue" JSONB,
    "toValue" JSONB,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "TaskEvent_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Project" (
    "id" TEXT NOT NULL,
    "workspaceId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "icon" TEXT,
    "description" TEXT NOT NULL DEFAULT '',
    "status" "ProjectStatus" NOT NULL DEFAULT 'PLANNED',
    "leadId" TEXT,
    "targetDate" TIMESTAMP(3),
    "startedAt" TIMESTAMP(3),
    "completedAt" TIMESTAMP(3),
    "createdById" TEXT,
    "createdByLabel" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    -- Full-text search (H5 FR-30): name at weight A, description at weight B.
    "searchVector" tsvector GENERATED ALWAYS AS (
        setweight(to_tsvector('simple', coalesce("name", '')), 'A')
        || setweight(to_tsvector('simple', left(coalesce("description", ''), 10000)), 'B')
    ) STORED,

    CONSTRAINT "Project_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ProjectDecision" (
    "projectId" TEXT NOT NULL,
    "decisionId" TEXT NOT NULL,
    "workspaceId" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ProjectDecision_pkey" PRIMARY KEY ("projectId","decisionId")
);

-- CreateTable
CREATE TABLE "Cycle" (
    "id" TEXT NOT NULL,
    "workspaceId" TEXT NOT NULL,
    "number" INTEGER NOT NULL,
    "startsAt" TIMESTAMP(3) NOT NULL,
    "endsAt" TIMESTAMP(3) NOT NULL,
    "startedAt" TIMESTAMP(3),
    "completedAt" TIMESTAMP(3),
    "scopeAtStart" INTEGER,
    "report" JSONB,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "Cycle_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "CycleSnapshot" (
    "cycleId" TEXT NOT NULL,
    "day" TIMESTAMP(3) NOT NULL,
    "scope" INTEGER NOT NULL,
    "started" INTEGER NOT NULL,
    "done" INTEGER NOT NULL,
    "decisionsDelivered" INTEGER NOT NULL,

    CONSTRAINT "CycleSnapshot_pkey" PRIMARY KEY ("cycleId","day")
);

-- CreateTable
CREATE TABLE "GitHubInstallation" (
    "id" TEXT NOT NULL,
    "installationId" BIGINT NOT NULL,
    "accountLogin" TEXT NOT NULL,
    "accountType" TEXT NOT NULL,
    "suspendedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "GitHubInstallation_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "GitHubConnection" (
    "id" TEXT NOT NULL,
    "workspaceId" TEXT NOT NULL,
    "installationRef" TEXT NOT NULL,
    "connectedById" TEXT,
    "connectedByLabel" TEXT NOT NULL,
    "whyComments" BOOLEAN NOT NULL DEFAULT false,
    "adrRepoId" BIGINT,
    "adrPath" TEXT NOT NULL DEFAULT 'docs/adr',
    "adrPullUrl" TEXT,
    "adrPublishedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "GitHubConnection_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "GitHubRepository" (
    "id" TEXT NOT NULL,
    "installationRef" TEXT NOT NULL,
    "repoId" BIGINT NOT NULL,
    "fullName" TEXT NOT NULL,
    "isPrivate" BOOLEAN NOT NULL,
    "defaultBranch" TEXT,
    "canWriteContents" BOOLEAN NOT NULL DEFAULT false,
    "removedAt" TIMESTAMP(3),

    CONSTRAINT "GitHubRepository_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "GitHubLink" (
    "id" TEXT NOT NULL,
    "workspaceId" TEXT NOT NULL,
    "taskId" TEXT,
    "decisionId" TEXT,
    "kind" "GitHubLinkKind" NOT NULL,
    "origin" "GitHubLinkOrigin" NOT NULL,
    "repoFullName" TEXT NOT NULL,
    "number" INTEGER,
    "sha" TEXT,
    "mergeSha" TEXT,
    "url" TEXT NOT NULL,
    "title" TEXT,
    "state" "GitHubLinkState" NOT NULL DEFAULT 'UNKNOWN',
    "reviewRequested" BOOLEAN NOT NULL DEFAULT false,
    "closing" BOOLEAN NOT NULL DEFAULT false,
    "branch" TEXT,
    "authorLogin" TEXT,
    "authorGitHubId" BIGINT,
    "mergedAt" TIMESTAMP(3),
    "closedAt" TIMESTAMP(3),
    "whyCommentId" BIGINT,
    "whyCommentAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "GitHubLink_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "GitHubDelivery" (
    "id" TEXT NOT NULL,
    "event" TEXT NOT NULL,
    "receivedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "GitHubDelivery_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Automation" (
    "id" TEXT NOT NULL,
    "workspaceId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "enabled" BOOLEAN NOT NULL DEFAULT false,
    "trigger" "WorkEventKind" NOT NULL,
    "conditions" JSONB NOT NULL DEFAULT '[]',
    "actions" JSONB NOT NULL,
    "position" TEXT NOT NULL,
    "createdById" TEXT,
    "createdByLabel" TEXT NOT NULL,
    "failureStreak" INTEGER NOT NULL DEFAULT 0,
    "lastRunAt" TIMESTAMP(3),
    "lastError" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "Automation_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "AutomationRun" (
    "id" TEXT NOT NULL,
    "automationId" TEXT NOT NULL,
    "workspaceId" TEXT NOT NULL,
    "eventId" BIGINT NOT NULL,
    "subjectLabel" TEXT NOT NULL,
    "outcome" "AutomationRunOutcome" NOT NULL,
    "detail" TEXT,
    "actionCount" INTEGER NOT NULL DEFAULT 0,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "AutomationRun_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "WorkEvent" (
    "id" BIGSERIAL NOT NULL,
    "workspaceId" TEXT NOT NULL,
    "kind" "WorkEventKind" NOT NULL,
    "taskIds" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "decisionId" TEXT,
    "cycleId" TEXT,
    "linkId" TEXT,
    "actorId" TEXT,
    "ruleId" TEXT,
    "depth" INTEGER NOT NULL DEFAULT 0,
    "payload" JSONB NOT NULL DEFAULT '{}',
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "processedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "WorkEvent_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "Task_idempotencyKey_key" ON "Task"("idempotencyKey");

-- CreateIndex
CREATE INDEX "Task_workspaceId_status_position_idx" ON "Task"("workspaceId", "status", "position");

-- CreateIndex
CREATE INDEX "Task_assigneeId_status_dueOn_idx" ON "Task"("assigneeId", "status", "dueOn");

-- CreateIndex
CREATE INDEX "Task_decisionId_status_idx" ON "Task"("decisionId", "status");

-- CreateIndex
CREATE INDEX "Task_projectId_status_idx" ON "Task"("projectId", "status");

-- CreateIndex
CREATE INDEX "Task_cycleId_status_idx" ON "Task"("cycleId", "status");

-- CreateIndex
CREATE INDEX "Task_sourcePageId_sourcePageBlockId_idx" ON "Task"("sourcePageId", "sourcePageBlockId");

-- CreateIndex
CREATE INDEX "Task_createdById_idx" ON "Task"("createdById");

-- CreateIndex
CREATE INDEX "Task_searchVector_idx" ON "Task" USING GIN ("searchVector");

-- CreateIndex
CREATE UNIQUE INDEX "Task_workspaceId_number_key" ON "Task"("workspaceId", "number");

-- CreateIndex
CREATE UNIQUE INDEX "Task_workspaceId_id_key" ON "Task"("workspaceId", "id");

-- CreateIndex
CREATE INDEX "TaskComment_taskId_createdAt_idx" ON "TaskComment"("taskId", "createdAt");

-- CreateIndex
CREATE INDEX "TaskComment_authorId_idx" ON "TaskComment"("authorId");

-- CreateIndex
CREATE INDEX "TaskEvent_taskId_createdAt_idx" ON "TaskEvent"("taskId", "createdAt");

-- CreateIndex
CREATE INDEX "TaskEvent_actorId_idx" ON "TaskEvent"("actorId");

-- CreateIndex
CREATE INDEX "Project_workspaceId_status_idx" ON "Project"("workspaceId", "status");

-- CreateIndex
CREATE INDEX "Project_leadId_idx" ON "Project"("leadId");

-- CreateIndex
CREATE INDEX "Project_searchVector_idx" ON "Project" USING GIN ("searchVector");

-- CreateIndex
CREATE INDEX "ProjectDecision_decisionId_idx" ON "ProjectDecision"("decisionId");

-- CreateIndex
CREATE INDEX "Cycle_workspaceId_startsAt_idx" ON "Cycle"("workspaceId", "startsAt");

-- CreateIndex
CREATE UNIQUE INDEX "Cycle_workspaceId_number_key" ON "Cycle"("workspaceId", "number");

-- CreateIndex
CREATE UNIQUE INDEX "GitHubInstallation_installationId_key" ON "GitHubInstallation"("installationId");

-- CreateIndex
CREATE INDEX "GitHubConnection_installationRef_idx" ON "GitHubConnection"("installationRef");

-- CreateIndex
CREATE UNIQUE INDEX "GitHubConnection_workspaceId_installationRef_key" ON "GitHubConnection"("workspaceId", "installationRef");

-- CreateIndex
CREATE UNIQUE INDEX "GitHubRepository_repoId_key" ON "GitHubRepository"("repoId");

-- CreateIndex
CREATE INDEX "GitHubRepository_installationRef_idx" ON "GitHubRepository"("installationRef");

-- CreateIndex
CREATE INDEX "GitHubRepository_fullName_idx" ON "GitHubRepository"("fullName");

-- CreateIndex
CREATE INDEX "GitHubLink_workspaceId_repoFullName_number_idx" ON "GitHubLink"("workspaceId", "repoFullName", "number");

-- CreateIndex
CREATE INDEX "GitHubLink_sha_idx" ON "GitHubLink"("sha");

-- CreateIndex
CREATE INDEX "GitHubLink_mergeSha_idx" ON "GitHubLink"("mergeSha");

-- CreateIndex
CREATE UNIQUE INDEX "GitHubLink_taskId_kind_repoFullName_number_sha_key" ON "GitHubLink"("taskId", "kind", "repoFullName", "number", "sha");

-- CreateIndex
CREATE UNIQUE INDEX "GitHubLink_decisionId_kind_repoFullName_number_sha_key" ON "GitHubLink"("decisionId", "kind", "repoFullName", "number", "sha");

-- CreateIndex
CREATE INDEX "GitHubDelivery_receivedAt_idx" ON "GitHubDelivery"("receivedAt");

-- CreateIndex
CREATE INDEX "Automation_workspaceId_trigger_enabled_idx" ON "Automation"("workspaceId", "trigger", "enabled");

-- CreateIndex
CREATE INDEX "AutomationRun_automationId_createdAt_idx" ON "AutomationRun"("automationId", "createdAt" DESC);

-- CreateIndex
CREATE INDEX "AutomationRun_workspaceId_createdAt_idx" ON "AutomationRun"("workspaceId", "createdAt");

-- CreateIndex
CREATE UNIQUE INDEX "AutomationRun_automationId_eventId_subjectLabel_key" ON "AutomationRun"("automationId", "eventId", "subjectLabel");

-- CreateIndex
CREATE INDEX "WorkEvent_workspaceId_id_idx" ON "WorkEvent"("workspaceId", "id");

-- CreateIndex
CREATE INDEX "Notification_recipientUserId_taskId_readAt_idx" ON "Notification"("recipientUserId", "taskId", "readAt");

-- CreateIndex
CREATE INDEX "Notification_taskId_idx" ON "Notification"("taskId");

-- CreateIndex
CREATE INDEX "Decision_workspaceId_deliveredAt_idx" ON "Decision"("workspaceId", "deliveredAt");

-- CreateIndex
CREATE UNIQUE INDEX "Decision_workspaceId_number_key" ON "Decision"("workspaceId", "number");

-- CreateIndex
CREATE UNIQUE INDEX "PageTask_taskId_key" ON "PageTask"("taskId");

-- AddForeignKey
ALTER TABLE "Notification" ADD CONSTRAINT "Notification_taskId_fkey" FOREIGN KEY ("taskId") REFERENCES "Task"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PageTask" ADD CONSTRAINT "PageTask_taskId_fkey" FOREIGN KEY ("taskId") REFERENCES "Task"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Task" ADD CONSTRAINT "Task_workspaceId_fkey" FOREIGN KEY ("workspaceId") REFERENCES "Workspace"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Task" ADD CONSTRAINT "Task_assigneeId_fkey" FOREIGN KEY ("assigneeId") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Task" ADD CONSTRAINT "Task_createdById_fkey" FOREIGN KEY ("createdById") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Task" ADD CONSTRAINT "Task_decisionId_fkey" FOREIGN KEY ("decisionId") REFERENCES "Decision"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Task" ADD CONSTRAINT "Task_projectId_fkey" FOREIGN KEY ("projectId") REFERENCES "Project"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Task" ADD CONSTRAINT "Task_cycleId_fkey" FOREIGN KEY ("cycleId") REFERENCES "Cycle"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "TaskComment" ADD CONSTRAINT "TaskComment_taskId_fkey" FOREIGN KEY ("taskId") REFERENCES "Task"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "TaskComment" ADD CONSTRAINT "TaskComment_authorId_fkey" FOREIGN KEY ("authorId") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "TaskEvent" ADD CONSTRAINT "TaskEvent_taskId_fkey" FOREIGN KEY ("taskId") REFERENCES "Task"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Project" ADD CONSTRAINT "Project_workspaceId_fkey" FOREIGN KEY ("workspaceId") REFERENCES "Workspace"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Project" ADD CONSTRAINT "Project_leadId_fkey" FOREIGN KEY ("leadId") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ProjectDecision" ADD CONSTRAINT "ProjectDecision_projectId_fkey" FOREIGN KEY ("projectId") REFERENCES "Project"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ProjectDecision" ADD CONSTRAINT "ProjectDecision_decisionId_fkey" FOREIGN KEY ("decisionId") REFERENCES "Decision"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Cycle" ADD CONSTRAINT "Cycle_workspaceId_fkey" FOREIGN KEY ("workspaceId") REFERENCES "Workspace"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CycleSnapshot" ADD CONSTRAINT "CycleSnapshot_cycleId_fkey" FOREIGN KEY ("cycleId") REFERENCES "Cycle"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "GitHubConnection" ADD CONSTRAINT "GitHubConnection_workspaceId_fkey" FOREIGN KEY ("workspaceId") REFERENCES "Workspace"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "GitHubConnection" ADD CONSTRAINT "GitHubConnection_installationRef_fkey" FOREIGN KEY ("installationRef") REFERENCES "GitHubInstallation"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "GitHubRepository" ADD CONSTRAINT "GitHubRepository_installationRef_fkey" FOREIGN KEY ("installationRef") REFERENCES "GitHubInstallation"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "GitHubLink" ADD CONSTRAINT "GitHubLink_taskId_fkey" FOREIGN KEY ("taskId") REFERENCES "Task"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "GitHubLink" ADD CONSTRAINT "GitHubLink_decisionId_fkey" FOREIGN KEY ("decisionId") REFERENCES "Decision"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Automation" ADD CONSTRAINT "Automation_workspaceId_fkey" FOREIGN KEY ("workspaceId") REFERENCES "Workspace"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AutomationRun" ADD CONSTRAINT "AutomationRun_automationId_fkey" FOREIGN KEY ("automationId") REFERENCES "Automation"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- ---------------------------------------------------------------------------
-- Hand-written: what Prisma cannot express.
-- ---------------------------------------------------------------------------

-- Decision numbers (FR-71): every existing decision, soft-deleted ones
-- included so numbers are never reused, numbered per workspace in creation
-- order (ties by id); the workspace counter is the highest number.
UPDATE "Decision" d SET "number" = s."rn"
FROM (
    SELECT "id", row_number() OVER (PARTITION BY "workspaceId" ORDER BY "createdAt", "id") AS "rn"
    FROM "Decision"
) s
WHERE d."id" = s."id";

UPDATE "Workspace" w SET "decisionCounter" = coalesce((SELECT max("number") FROM "Decision" WHERE "workspaceId" = w."id"), 0);

-- New decisions take the next number in their creation transaction:
-- decisionService.create sets it with nextDecisionNumber
-- (server/work/numbering.ts). An insert that leaves it null (an older code
-- path, a script or a test writing rows directly) is numbered here from the
-- same counter, so every row has one and no number is used twice. The
-- counter update also serializes concurrent creates in one workspace.
CREATE FUNCTION "Decision_assign_number"() RETURNS trigger AS $$
BEGIN
    IF NEW."number" IS NULL THEN
        UPDATE "Workspace" SET "decisionCounter" = "decisionCounter" + 1
        WHERE "id" = NEW."workspaceId"
        RETURNING "decisionCounter" INTO NEW."number";
    END IF;
    RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER "Decision_assign_number" BEFORE INSERT ON "Decision"
    FOR EACH ROW EXECUTE FUNCTION "Decision_assign_number"();

-- Prisma keeps the field optional so H2 to H4 code compiles unchanged; the
-- database requires it (added NOT VALID, then validated against the backfill).
ALTER TABLE "Decision" ADD CONSTRAINT "Decision_number_check" CHECK ("number" IS NOT NULL AND "number" >= 1) NOT VALID;
ALTER TABLE "Decision" VALIDATE CONSTRAINT "Decision_number_check";

-- Workspaces (FR-2, FR-38): a prefix of 2 to 5 characters, A to Z and 0 to 9,
-- starting with a letter; cycles of 1 to 4 weeks starting on an ISO weekday.
ALTER TABLE "Workspace" ADD CONSTRAINT "Workspace_taskPrefix_check" CHECK ("taskPrefix" IS NULL OR "taskPrefix" ~ '^[A-Z][A-Z0-9]{1,4}$');
ALTER TABLE "Workspace" ADD CONSTRAINT "Workspace_counters_check" CHECK ("taskCounter" >= 0 AND "decisionCounter" >= 0);
ALTER TABLE "Workspace" ADD CONSTRAINT "Workspace_cycleWeeks_check" CHECK ("cycleWeeks" BETWEEN 1 AND 4);
ALTER TABLE "Workspace" ADD CONSTRAINT "Workspace_cycleStartDay_check" CHECK ("cycleStartDay" BETWEEN 1 AND 7);

-- Tasks (FR-1, FR-3, FR-19, FR-26, FR-28): a title of 1 to 200 characters, a
-- description up to 20,000, an estimate in points, a quote up to 300, and the
-- source columns its kind needs. Source ids are plain columns (no foreign
-- key), so they stay when the source goes and the check keeps holding.
ALTER TABLE "Task" ADD CONSTRAINT "Task_title_check" CHECK (char_length("title") BETWEEN 1 AND 200);
ALTER TABLE "Task" ADD CONSTRAINT "Task_description_check" CHECK (char_length("description") <= 20000);
ALTER TABLE "Task" ADD CONSTRAINT "Task_estimate_check" CHECK ("estimate" IS NULL OR "estimate" IN (1, 2, 3, 5, 8));
ALTER TABLE "Task" ADD CONSTRAINT "Task_number_check" CHECK ("number" >= 1);
ALTER TABLE "Task" ADD CONSTRAINT "Task_sourceQuote_check" CHECK ("sourceQuote" IS NULL OR char_length("sourceQuote") <= 300);
ALTER TABLE "Task" ADD CONSTRAINT "Task_source_check" CHECK (
    "sourceKind" IS NULL
    OR "sourceKind" = 'FOLLOW_UP'
    OR ("sourceKind" = 'ACTION_ITEM' AND "sourcePageId" IS NOT NULL AND "sourcePageBlockId" IS NOT NULL)
    OR ("sourceKind" = 'MESSAGE' AND ("sourceMessageId" IS NOT NULL OR "sourceConversationId" IS NOT NULL))
    OR ("sourceKind" = 'COMMENT' AND "sourceCommentId" IS NOT NULL)
);

-- One task per action item (FR-26): converting again finds it.
CREATE UNIQUE INDEX "Task_action_item_key" ON "Task"("sourcePageId", "sourcePageBlockId") WHERE "sourceKind" = 'ACTION_ITEM';

-- Comments (FR-15): up to 4,000 characters ("" once deleted).
ALTER TABLE "TaskComment" ADD CONSTRAINT "TaskComment_body_check" CHECK (char_length("body") <= 4000);

-- Projects (FR-29): a name of 1 to 80 characters, a description up to 10,000.
ALTER TABLE "Project" ADD CONSTRAINT "Project_name_check" CHECK (char_length(btrim("name")) BETWEEN 1 AND 80);
ALTER TABLE "Project" ADD CONSTRAINT "Project_description_check" CHECK (char_length("description") <= 10000);
ALTER TABLE "Project" ADD CONSTRAINT "Project_icon_check" CHECK ("icon" IS NULL OR char_length("icon") BETWEEN 1 AND 32);

-- Cycles (FR-38): a number from 1 and an end after the start.
ALTER TABLE "Cycle" ADD CONSTRAINT "Cycle_number_check" CHECK ("number" >= 1);
ALTER TABLE "Cycle" ADD CONSTRAINT "Cycle_dates_check" CHECK ("endsAt" > "startsAt");

-- GitHub links (FR-51, FR-53): on exactly one of a task and a decision; pull
-- requests and issues by number, commits by SHA; a title up to 256. number
-- and sha are null on the other kinds, so the Prisma unique keys cannot stop
-- duplicates (nulls are distinct): these partial unique indexes do.
ALTER TABLE "GitHubLink" ADD CONSTRAINT "GitHubLink_target_check" CHECK (num_nonnulls("taskId", "decisionId") = 1);
ALTER TABLE "GitHubLink" ADD CONSTRAINT "GitHubLink_kind_check" CHECK (
    ("kind" IN ('PULL_REQUEST', 'ISSUE') AND "number" IS NOT NULL AND "sha" IS NULL)
    OR ("kind" = 'COMMIT' AND "sha" IS NOT NULL AND "number" IS NULL)
);
ALTER TABLE "GitHubLink" ADD CONSTRAINT "GitHubLink_title_check" CHECK ("title" IS NULL OR char_length("title") <= 256);
CREATE UNIQUE INDEX "GitHubLink_task_number_key" ON "GitHubLink"("taskId", "kind", "repoFullName", "number") WHERE "taskId" IS NOT NULL AND "number" IS NOT NULL;
CREATE UNIQUE INDEX "GitHubLink_task_sha_key" ON "GitHubLink"("taskId", "repoFullName", "sha") WHERE "taskId" IS NOT NULL AND "sha" IS NOT NULL;
CREATE UNIQUE INDEX "GitHubLink_decision_number_key" ON "GitHubLink"("decisionId", "kind", "repoFullName", "number") WHERE "decisionId" IS NOT NULL AND "number" IS NOT NULL;
CREATE UNIQUE INDEX "GitHubLink_decision_sha_key" ON "GitHubLink"("decisionId", "repoFullName", "sha") WHERE "decisionId" IS NOT NULL AND "sha" IS NOT NULL;

-- Rules (FR-62, FR-68): a name of 1 to 80 characters; a run's reason up to 300.
ALTER TABLE "Automation" ADD CONSTRAINT "Automation_name_check" CHECK (char_length(btrim("name")) BETWEEN 1 AND 80);
ALTER TABLE "AutomationRun" ADD CONSTRAINT "AutomationRun_detail_check" CHECK ("detail" IS NULL OR char_length("detail") <= 300);
ALTER TABLE "WorkEvent" ADD CONSTRAINT "WorkEvent_depth_check" CHECK ("depth" >= 0 AND "attempts" >= 0);

-- Sweeps: open tasks with an assignee and a due date (due notifications,
-- FR-11), work events not yet processed (the outbox), and cycles not yet
-- completed (FR-39).
CREATE INDEX "Task_dueOn_open_idx" ON "Task"("dueOn") WHERE "status" IN ('BACKLOG', 'TODO', 'IN_PROGRESS', 'IN_REVIEW') AND "dueOn" IS NOT NULL AND "assigneeId" IS NOT NULL;
CREATE INDEX "WorkEvent_createdAt_pending_idx" ON "WorkEvent"("createdAt") WHERE "processedAt" IS NULL;
CREATE INDEX "Cycle_endsAt_open_idx" ON "Cycle"("endsAt") WHERE "completedAt" IS NULL;
