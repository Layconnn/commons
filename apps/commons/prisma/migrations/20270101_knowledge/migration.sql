-- Knowledge (H4 TDD, Data model). Additive only: new enums, enum values,
-- nullable columns, new tables and indexes, and three relaxed CHECKs
-- (attachments and saved items gain a page target; a decision may come from a
-- page). Existing rows read unchanged and no data is backfilled: existing
-- workspaces start with no pages (NFR-1).
--
-- Enum values added to existing types here are not used by any statement in
-- this migration (PostgreSQL refuses a new value in the transaction that adds
-- it). The new enum types are created, not altered, so the CHECKs may use them.

-- CreateEnum
CREATE TYPE "PageKind" AS ENUM ('DOC', 'DATABASE');

-- CreateEnum
CREATE TYPE "PageAccess" AS ENUM ('WORKSPACE', 'LOCKED', 'PRIVATE');

-- CreateEnum
CREATE TYPE "PageRefKind" AS ENUM ('PAGE_LINK', 'DECISION_EMBED', 'DECISION_LINK', 'DISCUSSION_LINK', 'MENTION');

-- CreateEnum
CREATE TYPE "PageVersionKind" AS ENUM ('AUTO', 'NAMED', 'BEFORE_RESTORE', 'RESTORE');

-- CreateEnum
CREATE TYPE "DatabaseViewType" AS ENUM ('TABLE', 'BOARD');

-- AlterEnum
-- This migration adds more than one value to an enum.
-- With PostgreSQL versions 11 and earlier, this is not possible
-- in a single migration. This can be worked around by creating
-- multiple migrations, each migration adding only one value to
-- the enum.


ALTER TYPE "NotificationType" ADD VALUE 'PAGE_MENTION';
ALTER TYPE "NotificationType" ADD VALUE 'PAGE_COMMENT';
ALTER TYPE "NotificationType" ADD VALUE 'PAGE_TASK_ASSIGNED';
ALTER TYPE "NotificationType" ADD VALUE 'PAGE_VERIFICATION_DUE';

-- AlterEnum
-- This migration adds more than one value to an enum.
-- With PostgreSQL versions 11 and earlier, this is not possible
-- in a single migration. This can be worked around by creating
-- multiple migrations, each migration adding only one value to
-- the enum.


ALTER TYPE "ActivityKind" ADD VALUE 'PAGE_CREATED';
ALTER TYPE "ActivityKind" ADD VALUE 'PAGE_ARCHIVED';
ALTER TYPE "ActivityKind" ADD VALUE 'PAGE_RESTORED';
ALTER TYPE "ActivityKind" ADD VALUE 'PAGE_VERIFIED';
ALTER TYPE "ActivityKind" ADD VALUE 'PAGE_VERSION_NAMED';
ALTER TYPE "ActivityKind" ADD VALUE 'DATABASE_CREATED';
ALTER TYPE "ActivityKind" ADD VALUE 'DECISION_PROPOSED_FROM_PAGE';

-- AlterEnum
ALTER TYPE "ActivitySubjectType" ADD VALUE 'PAGE';

-- AlterTable
ALTER TABLE "Notification" ADD COLUMN     "pageId" TEXT;

-- AlterTable
ALTER TABLE "Decision" ADD COLUMN     "sourcePageBlockId" TEXT,
ADD COLUMN     "sourcePageId" TEXT;

-- AlterTable
ALTER TABLE "SavedItem" ADD COLUMN     "pageId" TEXT;

-- AlterTable
ALTER TABLE "Attachment" ADD COLUMN     "pageId" TEXT;

-- CreateTable
CREATE TABLE "Page" (
    "id" TEXT NOT NULL,
    "workspaceId" TEXT NOT NULL,
    "kind" "PageKind" NOT NULL DEFAULT 'DOC',
    "parentId" TEXT,
    "databaseId" TEXT,
    "position" TEXT NOT NULL,
    "title" TEXT NOT NULL DEFAULT '',
    "icon" TEXT,
    "access" "PageAccess" NOT NULL DEFAULT 'WORKSPACE',
    "createdById" TEXT,
    "createdByLabel" TEXT NOT NULL,
    "ownerId" TEXT,
    "isTemplate" BOOLEAN NOT NULL DEFAULT false,
    "templateDescription" TEXT,
    "fromTemplate" TEXT,
    "docState" BYTEA,
    "docSeq" INTEGER NOT NULL DEFAULT 0,
    "lastSeq" INTEGER NOT NULL DEFAULT 0,
    "derivedSeq" INTEGER NOT NULL DEFAULT 0,
    "derivedAt" TIMESTAMP(3),
    "contentJson" JSONB,
    "plainText" TEXT NOT NULL DEFAULT '',
    "wordCount" INTEGER NOT NULL DEFAULT 0,
    "pendingEditorIds" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "lastVersionAt" TIMESTAMP(3),
    "lastEditedAt" TIMESTAMP(3),
    "lastEditedById" TEXT,
    "lastEditedLabel" TEXT,
    "dbSchema" JSONB,
    "properties" JSONB,
    "verifiedAt" TIMESTAMP(3),
    "verifiedById" TEXT,
    "verifiedByLabel" TEXT,
    "verifiedUntil" TIMESTAMP(3),
    "verificationNotifiedFor" TIMESTAMP(3),
    "editorsSinceVerified" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "archivedAt" TIMESTAMP(3),
    "archivedById" TEXT,
    "archiveRootId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    -- Full-text search (H4 FR-12): title at weight A, text at weight B, with
    -- the same 'simple' configuration as the other vectors.
    "searchVector" tsvector GENERATED ALWAYS AS (
        setweight(to_tsvector('simple', coalesce("title", '')), 'A')
        || setweight(to_tsvector('simple', left(coalesce("plainText", ''), 100000)), 'B')
    ) STORED,

    CONSTRAINT "Page_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "PageUpdate" (
    "id" BIGSERIAL NOT NULL,
    "pageId" TEXT NOT NULL,
    "seq" INTEGER NOT NULL,
    "update" BYTEA NOT NULL,
    "userId" TEXT,
    "nonce" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "PageUpdate_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "PageEditor" (
    "pageId" TEXT NOT NULL,
    "workspaceId" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "addedById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "PageEditor_pkey" PRIMARY KEY ("pageId","userId")
);

-- CreateTable
CREATE TABLE "PageReference" (
    "id" TEXT NOT NULL,
    "workspaceId" TEXT NOT NULL,
    "pageId" TEXT NOT NULL,
    "blockId" TEXT NOT NULL,
    "kind" "PageRefKind" NOT NULL,
    "targetKey" TEXT NOT NULL,
    "targetPageId" TEXT,
    "targetDecisionId" TEXT,
    "targetDiscussionId" TEXT,
    "targetUserId" TEXT,
    "snippet" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "PageReference_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "PageTask" (
    "id" TEXT NOT NULL,
    "workspaceId" TEXT NOT NULL,
    "pageId" TEXT NOT NULL,
    "blockId" TEXT NOT NULL,
    "text" TEXT NOT NULL,
    "assigneeId" TEXT,
    "dueOn" TIMESTAMP(3),
    "checked" BOOLEAN NOT NULL DEFAULT false,
    "checkedAt" TIMESTAMP(3),
    "decisionId" TEXT,
    "notifiedAssigneeId" TEXT,
    "seenAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "PageTask_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "PageCommentThread" (
    "id" TEXT NOT NULL,
    "workspaceId" TEXT NOT NULL,
    "pageId" TEXT NOT NULL,
    "blockId" TEXT,
    "quote" TEXT NOT NULL,
    "anchorStart" TEXT,
    "anchorEnd" TEXT,
    "resolvedAt" TIMESTAMP(3),
    "resolvedById" TEXT,
    "resolvedByLabel" TEXT,
    "createdById" TEXT,
    "createdByLabel" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "PageCommentThread_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "PageComment" (
    "id" TEXT NOT NULL,
    "threadId" TEXT NOT NULL,
    "workspaceId" TEXT NOT NULL,
    "authorId" TEXT,
    "authorLabel" TEXT NOT NULL,
    "body" TEXT NOT NULL,
    "editedAt" TIMESTAMP(3),
    "deletedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "PageComment_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "PageVersion" (
    "id" TEXT NOT NULL,
    "workspaceId" TEXT NOT NULL,
    "pageId" TEXT NOT NULL,
    "kind" "PageVersionKind" NOT NULL,
    "name" TEXT,
    "seq" INTEGER NOT NULL,
    "title" TEXT NOT NULL,
    "state" BYTEA NOT NULL,
    "editorIds" TEXT[],
    "editorLabels" TEXT[],
    "createdById" TEXT,
    "createdByLabel" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "PageVersion_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "DatabaseView" (
    "id" TEXT NOT NULL,
    "workspaceId" TEXT NOT NULL,
    "databaseId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "type" "DatabaseViewType" NOT NULL DEFAULT 'TABLE',
    "filters" JSONB NOT NULL DEFAULT '[]',
    "sorts" JSONB NOT NULL DEFAULT '[]',
    "groupBy" TEXT,
    "hidden" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "cardProps" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "position" TEXT NOT NULL,
    "createdById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "DatabaseView_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "Page_workspaceId_parentId_position_idx" ON "Page"("workspaceId", "parentId", "position");

-- CreateIndex
CREATE INDEX "Page_databaseId_position_idx" ON "Page"("databaseId", "position");

-- CreateIndex
CREATE INDEX "Page_workspaceId_lastEditedAt_idx" ON "Page"("workspaceId", "lastEditedAt" DESC);

-- CreateIndex
CREATE INDEX "Page_createdById_access_idx" ON "Page"("createdById", "access");

-- CreateIndex
CREATE INDEX "Page_ownerId_idx" ON "Page"("ownerId");

-- CreateIndex
CREATE INDEX "Page_searchVector_idx" ON "Page" USING GIN ("searchVector");

-- CreateIndex
CREATE UNIQUE INDEX "Page_workspaceId_id_key" ON "Page"("workspaceId", "id");

-- CreateIndex
CREATE UNIQUE INDEX "PageUpdate_pageId_seq_key" ON "PageUpdate"("pageId", "seq");

-- CreateIndex
CREATE UNIQUE INDEX "PageUpdate_pageId_nonce_key" ON "PageUpdate"("pageId", "nonce");

-- CreateIndex
CREATE INDEX "PageEditor_userId_idx" ON "PageEditor"("userId");

-- CreateIndex
CREATE INDEX "PageReference_targetPageId_idx" ON "PageReference"("targetPageId");

-- CreateIndex
CREATE INDEX "PageReference_targetDecisionId_idx" ON "PageReference"("targetDecisionId");

-- CreateIndex
CREATE INDEX "PageReference_targetUserId_idx" ON "PageReference"("targetUserId");

-- CreateIndex
CREATE UNIQUE INDEX "PageReference_pageId_blockId_targetKey_key" ON "PageReference"("pageId", "blockId", "targetKey");

-- CreateIndex
CREATE INDEX "PageTask_assigneeId_checked_dueOn_idx" ON "PageTask"("assigneeId", "checked", "dueOn");

-- CreateIndex
CREATE INDEX "PageTask_decisionId_idx" ON "PageTask"("decisionId");

-- CreateIndex
CREATE UNIQUE INDEX "PageTask_pageId_blockId_key" ON "PageTask"("pageId", "blockId");

-- CreateIndex
CREATE INDEX "PageCommentThread_pageId_resolvedAt_idx" ON "PageCommentThread"("pageId", "resolvedAt");

-- CreateIndex
CREATE INDEX "PageComment_threadId_createdAt_idx" ON "PageComment"("threadId", "createdAt");

-- CreateIndex
CREATE INDEX "PageComment_authorId_idx" ON "PageComment"("authorId");

-- CreateIndex
CREATE INDEX "PageVersion_pageId_createdAt_idx" ON "PageVersion"("pageId", "createdAt" DESC);

-- CreateIndex
CREATE INDEX "DatabaseView_databaseId_position_idx" ON "DatabaseView"("databaseId", "position");

-- CreateIndex
CREATE INDEX "Notification_recipientUserId_pageId_readAt_idx" ON "Notification"("recipientUserId", "pageId", "readAt");

-- CreateIndex
CREATE INDEX "Decision_sourcePageId_idx" ON "Decision"("sourcePageId");

-- CreateIndex
CREATE UNIQUE INDEX "SavedItem_userId_pageId_key" ON "SavedItem"("userId", "pageId");

-- CreateIndex
CREATE INDEX "Attachment_pageId_idx" ON "Attachment"("pageId");

-- AddForeignKey
ALTER TABLE "Notification" ADD CONSTRAINT "Notification_pageId_fkey" FOREIGN KEY ("pageId") REFERENCES "Page"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Decision" ADD CONSTRAINT "Decision_sourcePageId_fkey" FOREIGN KEY ("sourcePageId") REFERENCES "Page"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SavedItem" ADD CONSTRAINT "SavedItem_pageId_fkey" FOREIGN KEY ("pageId") REFERENCES "Page"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Attachment" ADD CONSTRAINT "Attachment_pageId_fkey" FOREIGN KEY ("pageId") REFERENCES "Page"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Page" ADD CONSTRAINT "Page_workspaceId_fkey" FOREIGN KEY ("workspaceId") REFERENCES "Workspace"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Page" ADD CONSTRAINT "Page_parentId_fkey" FOREIGN KEY ("parentId") REFERENCES "Page"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Page" ADD CONSTRAINT "Page_databaseId_fkey" FOREIGN KEY ("databaseId") REFERENCES "Page"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Page" ADD CONSTRAINT "Page_createdById_fkey" FOREIGN KEY ("createdById") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Page" ADD CONSTRAINT "Page_ownerId_fkey" FOREIGN KEY ("ownerId") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PageUpdate" ADD CONSTRAINT "PageUpdate_pageId_fkey" FOREIGN KEY ("pageId") REFERENCES "Page"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PageEditor" ADD CONSTRAINT "PageEditor_pageId_fkey" FOREIGN KEY ("pageId") REFERENCES "Page"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PageEditor" ADD CONSTRAINT "PageEditor_workspaceId_userId_fkey" FOREIGN KEY ("workspaceId", "userId") REFERENCES "WorkspaceMember"("workspaceId", "userId") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PageReference" ADD CONSTRAINT "PageReference_pageId_fkey" FOREIGN KEY ("pageId") REFERENCES "Page"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PageReference" ADD CONSTRAINT "PageReference_targetPageId_fkey" FOREIGN KEY ("targetPageId") REFERENCES "Page"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PageTask" ADD CONSTRAINT "PageTask_pageId_fkey" FOREIGN KEY ("pageId") REFERENCES "Page"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PageCommentThread" ADD CONSTRAINT "PageCommentThread_pageId_fkey" FOREIGN KEY ("pageId") REFERENCES "Page"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PageComment" ADD CONSTRAINT "PageComment_threadId_fkey" FOREIGN KEY ("threadId") REFERENCES "PageCommentThread"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PageComment" ADD CONSTRAINT "PageComment_authorId_fkey" FOREIGN KEY ("authorId") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PageVersion" ADD CONSTRAINT "PageVersion_pageId_fkey" FOREIGN KEY ("pageId") REFERENCES "Page"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "DatabaseView" ADD CONSTRAINT "DatabaseView_databaseId_fkey" FOREIGN KEY ("databaseId") REFERENCES "Page"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- ---------------------------------------------------------------------------
-- Hand-written: what Prisma cannot express.
-- ---------------------------------------------------------------------------

-- Pages (FR-1, FR-4, FR-21, FR-25, FR-44, FR-59): a title up to 200
-- characters, text up to 200,000, a property schema exactly on databases,
-- rows under a database never also under a parent, templates never private or
-- rows, verification all set or all clear and never on a private page.
ALTER TABLE "Page" ADD CONSTRAINT "Page_title_check" CHECK (char_length("title") <= 200);
ALTER TABLE "Page" ADD CONSTRAINT "Page_plainText_check" CHECK (char_length("plainText") <= 200000);
ALTER TABLE "Page" ADD CONSTRAINT "Page_icon_check" CHECK ("icon" IS NULL OR char_length("icon") BETWEEN 1 AND 32);
ALTER TABLE "Page" ADD CONSTRAINT "Page_kind_schema_check" CHECK (("kind" = 'DATABASE') = ("dbSchema" IS NOT NULL));
ALTER TABLE "Page" ADD CONSTRAINT "Page_parent_or_database_check" CHECK ("databaseId" IS NULL OR "parentId" IS NULL);
ALTER TABLE "Page" ADD CONSTRAINT "Page_template_check" CHECK (NOT "isTemplate" OR ("access" <> 'PRIVATE' AND "databaseId" IS NULL));
ALTER TABLE "Page" ADD CONSTRAINT "Page_templateDescription_check" CHECK ("templateDescription" IS NULL OR char_length("templateDescription") <= 200);
-- verifiedById is left out: it may outlive an erased account as null.
ALTER TABLE "Page" ADD CONSTRAINT "Page_verification_check" CHECK (num_nulls("verifiedAt", "verifiedUntil", "verifiedByLabel") IN (0, 3));
ALTER TABLE "Page" ADD CONSTRAINT "Page_private_verification_check" CHECK ("access" <> 'PRIVATE' OR "verifiedAt" IS NULL);
ALTER TABLE "Page" ADD CONSTRAINT "Page_seq_check" CHECK ("docSeq" >= 0 AND "derivedSeq" >= 0 AND "docSeq" <= "lastSeq" AND "derivedSeq" <= "lastSeq");
ALTER TABLE "Page" ADD CONSTRAINT "Page_wordCount_check" CHECK ("wordCount" >= 0);

ALTER TABLE "PageUpdate" ADD CONSTRAINT "PageUpdate_seq_check" CHECK ("seq" >= 1);
ALTER TABLE "PageUpdate" ADD CONSTRAINT "PageUpdate_nonce_check" CHECK (char_length("nonce") BETWEEN 1 AND 80);

-- References (FR-33): exactly one target column, the one its kind names.
ALTER TABLE "PageReference" ADD CONSTRAINT "PageReference_target_check" CHECK (
  num_nonnulls("targetPageId", "targetDecisionId", "targetDiscussionId", "targetUserId") = 1
  AND (
    ("kind" = 'PAGE_LINK' AND "targetPageId" IS NOT NULL)
    OR ("kind" IN ('DECISION_EMBED', 'DECISION_LINK') AND "targetDecisionId" IS NOT NULL)
    OR ("kind" = 'DISCUSSION_LINK' AND "targetDiscussionId" IS NOT NULL)
    OR ("kind" = 'MENTION' AND "targetUserId" IS NOT NULL)
  )
);
ALTER TABLE "PageReference" ADD CONSTRAINT "PageReference_snippet_check" CHECK (char_length("snippet") <= 140);

ALTER TABLE "PageTask" ADD CONSTRAINT "PageTask_text_check" CHECK (char_length("text") <= 500);

-- Comments (FR-34, FR-35): a quote up to 300, a body up to 4,000 ("" once deleted).
ALTER TABLE "PageCommentThread" ADD CONSTRAINT "PageCommentThread_quote_check" CHECK (char_length("quote") <= 300);
ALTER TABLE "PageComment" ADD CONSTRAINT "PageComment_body_check" CHECK (char_length("body") <= 4000);

-- Versions (FR-40): a named version has a name of 1 to 80 characters.
ALTER TABLE "PageVersion" ADD CONSTRAINT "PageVersion_name_check" CHECK (
  ("kind" <> 'NAMED' OR "name" IS NOT NULL)
  AND ("name" IS NULL OR char_length(btrim("name")) BETWEEN 1 AND 80)
);

ALTER TABLE "DatabaseView" ADD CONSTRAINT "DatabaseView_name_check" CHECK (char_length(btrim("name")) BETWEEN 1 AND 60);

-- Relaxed: attachments and saved items gain a page target (FR-11, FR-19).
ALTER TABLE "Attachment" DROP CONSTRAINT "Attachment_target_check";
ALTER TABLE "Attachment" ADD CONSTRAINT "Attachment_target_check" CHECK (
  ("status" = 'PENDING' AND num_nonnulls("discussionId", "commentId", "decisionId", "messageId", "pageId") = 0)
  OR ("status" = 'ATTACHED' AND num_nonnulls("discussionId", "commentId", "decisionId", "messageId", "pageId") = 1)
);
ALTER TABLE "SavedItem" DROP CONSTRAINT "SavedItem_one_target_check";
ALTER TABLE "SavedItem" ADD CONSTRAINT "SavedItem_one_target_check"
  CHECK (num_nonnulls("discussionId", "commentId", "decisionId", "pageId") = 1);

-- A decision proposed from a page (FR-30, FR-66) has no other source. The
-- existing Decision_source_scope_check (the discussion pair detaches together)
-- is unchanged; every source column is SET NULL when its record goes, so this
-- only refuses a page combined with another source.
ALTER TABLE "Decision" ADD CONSTRAINT "Decision_page_source_check" CHECK (
  "sourcePageId" IS NULL
  OR ("sourceDiscussionId" IS NULL AND "sourceCommentId" IS NULL AND "sourceMessageId" IS NULL AND "sourcePollId" IS NULL)
);

-- Partial indexes (TDD, Data model): verification due dates, the sweep's
-- derive catch-up, the trash purge, and a workspace's templates.
CREATE INDEX "Page_verifiedUntil_due_idx" ON "Page"("workspaceId", "verifiedUntil") WHERE "verifiedUntil" IS NOT NULL AND "archivedAt" IS NULL;
CREATE INDEX "Page_derive_pending_idx" ON "Page"("lastEditedAt") WHERE "derivedSeq" < "lastSeq";
CREATE INDEX "Page_archivedAt_idx" ON "Page"("archivedAt") WHERE "archivedAt" IS NOT NULL;
CREATE INDEX "Page_templates_idx" ON "Page"("workspaceId") WHERE "isTemplate";
