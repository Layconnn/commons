-- Signature depth (H2 TDD, Data model). Additive only: new enums, enum
-- values, nullable columns (plus "type" with a GENERAL default), new tables
-- and indexes. Existing decisions read unchanged as GENERAL (NFR-1).
--
-- Enum values added here are not used by any statement in this migration
-- (PostgreSQL refuses a new value in the transaction that adds it), which is
-- why the review CHECK below compares the state as text.

-- CreateEnum
CREATE TYPE "DecisionType" AS ENUM ('GENERAL', 'ADR', 'RFC', 'PRODUCT', 'POLICY', 'INCIDENT');

-- CreateEnum
CREATE TYPE "DecisionConfidence" AS ENUM ('LOW', 'MEDIUM', 'HIGH');

-- CreateEnum
CREATE TYPE "DecisionReversibility" AS ENUM ('EASY', 'COSTLY', 'ONE_WAY');

-- CreateEnum
CREATE TYPE "AssumptionState" AS ENUM ('HOLDING', 'FAILED');

-- CreateEnum
CREATE TYPE "DecisionLinkType" AS ENUM ('DEPENDS_ON', 'CONFLICTS_WITH', 'RELATES_TO');

-- CreateEnum
CREATE TYPE "OutcomeResult" AS ENUM ('WORKED', 'PARTLY', 'DID_NOT_WORK', 'TOO_EARLY');

-- CreateEnum
CREATE TYPE "SavedViewPage" AS ENUM ('DECISIONS', 'TIMELINE', 'GRAPH', 'DISCUSSIONS');

-- AlterEnum
-- This migration adds more than one value to an enum.
-- With PostgreSQL versions 11 and earlier, this is not possible
-- in a single migration. This can be worked around by creating
-- multiple migrations, each migration adding only one value to
-- the enum.


ALTER TYPE "NotificationType" ADD VALUE 'REVISIT_DUE';
ALTER TYPE "NotificationType" ADD VALUE 'OUTCOME_REVIEW_DUE';
ALTER TYPE "NotificationType" ADD VALUE 'QUESTION_ANSWERED';
ALTER TYPE "NotificationType" ADD VALUE 'DISSENT_ADDED';

-- AlterEnum
ALTER TYPE "DecisionReviewState" ADD VALUE 'DISAGREE_COMMIT';

-- AlterEnum
-- This migration adds more than one value to an enum.
-- With PostgreSQL versions 11 and earlier, this is not possible
-- in a single migration. This can be worked around by creating
-- multiple migrations, each migration adding only one value to
-- the enum.


ALTER TYPE "ActivityKind" ADD VALUE 'DECISION_PROMOTED_FROM_COMMENT';
ALTER TYPE "ActivityKind" ADD VALUE 'QUESTION_ASKED';
ALTER TYPE "ActivityKind" ADD VALUE 'QUESTION_ANSWERED';
ALTER TYPE "ActivityKind" ADD VALUE 'QUESTION_REOPENED';
ALTER TYPE "ActivityKind" ADD VALUE 'DECISION_DISSENT_RECORDED';
ALTER TYPE "ActivityKind" ADD VALUE 'DECISION_DISSENT_EDITED';
ALTER TYPE "ActivityKind" ADD VALUE 'DECISION_DISSENT_WITHDRAWN';
ALTER TYPE "ActivityKind" ADD VALUE 'DECISION_LINKED';
ALTER TYPE "ActivityKind" ADD VALUE 'DECISION_UNLINKED';
ALTER TYPE "ActivityKind" ADD VALUE 'DECISION_REVISITED';
ALTER TYPE "ActivityKind" ADD VALUE 'DECISION_OUTCOME_REVIEWED';
ALTER TYPE "ActivityKind" ADD VALUE 'DECISION_DETAILS_CHANGED';

-- AlterEnum
ALTER TYPE "ActivitySubjectType" ADD VALUE 'QUESTION';

-- AlterTable
ALTER TABLE "Decision" ADD COLUMN     "confidence" "DecisionConfidence",
ADD COLUMN     "optionsMatrix" JSONB,
ADD COLUMN     "outcomeReviewAt" TIMESTAMP(3),
ADD COLUMN     "ownerId" TEXT,
ADD COLUMN     "reversibility" "DecisionReversibility",
ADD COLUMN     "revisitAt" TIMESTAMP(3),
ADD COLUMN     "sourceCommentId" TEXT,
ADD COLUMN     "sourceQuote" TEXT,
ADD COLUMN     "templateFields" JSONB,
ADD COLUMN     "templateText" TEXT,
ADD COLUMN     "type" "DecisionType" NOT NULL DEFAULT 'GENERAL';

-- AlterTable
ALTER TABLE "DecisionRevision" ADD COLUMN     "assumptions" JSONB,
ADD COLUMN     "confidence" "DecisionConfidence",
ADD COLUMN     "optionsMatrix" JSONB,
ADD COLUMN     "outcomeReviewAt" TIMESTAMP(3),
ADD COLUMN     "ownerId" TEXT,
ADD COLUMN     "ownerLabel" TEXT,
ADD COLUMN     "reversibility" "DecisionReversibility",
ADD COLUMN     "revisitAt" TIMESTAMP(3),
ADD COLUMN     "templateFields" JSONB,
ADD COLUMN     "type" "DecisionType" NOT NULL DEFAULT 'GENERAL';

-- CreateTable
CREATE TABLE "DecisionAssumption" (
    "id" TEXT NOT NULL,
    "workspaceId" TEXT NOT NULL,
    "decisionId" TEXT NOT NULL,
    "position" INTEGER NOT NULL,
    "text" TEXT NOT NULL,
    "state" "AssumptionState" NOT NULL DEFAULT 'HOLDING',
    "note" TEXT,
    "checkedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "DecisionAssumption_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "DecisionDissent" (
    "id" TEXT NOT NULL,
    "workspaceId" TEXT NOT NULL,
    "decisionId" TEXT NOT NULL,
    "authorId" TEXT,
    "authorLabel" TEXT NOT NULL,
    "body" TEXT NOT NULL,
    "editCount" INTEGER NOT NULL DEFAULT 0,
    "withdrawnAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "DecisionDissent_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "DecisionDissentRevision" (
    "id" TEXT NOT NULL,
    "dissentId" TEXT NOT NULL,
    "body" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "DecisionDissentRevision_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "DecisionLink" (
    "id" TEXT NOT NULL,
    "workspaceId" TEXT NOT NULL,
    "fromId" TEXT NOT NULL,
    "toId" TEXT NOT NULL,
    "type" "DecisionLinkType" NOT NULL,
    "createdById" TEXT,
    "createdByLabel" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "DecisionLink_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "DecisionRevisit" (
    "id" TEXT NOT NULL,
    "workspaceId" TEXT NOT NULL,
    "decisionId" TEXT NOT NULL,
    "actorId" TEXT,
    "actorLabel" TEXT NOT NULL,
    "dueAt" TIMESTAMP(3),
    "nextAt" TIMESTAMP(3),
    "choice" TEXT NOT NULL,
    "assumptions" JSONB NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "DecisionRevisit_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "DecisionOutcome" (
    "id" TEXT NOT NULL,
    "workspaceId" TEXT NOT NULL,
    "decisionId" TEXT NOT NULL,
    "actorId" TEXT,
    "actorLabel" TEXT NOT NULL,
    "result" "OutcomeResult" NOT NULL,
    "learning" TEXT,
    "nextStep" TEXT NOT NULL,
    "nextAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "DecisionOutcome_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "CommentQuestion" (
    "id" TEXT NOT NULL,
    "workspaceId" TEXT NOT NULL,
    "discussionId" TEXT NOT NULL,
    "commentId" TEXT NOT NULL,
    "askerId" TEXT,
    "answeredAt" TIMESTAMP(3),
    "answerCommentId" TEXT,
    "answerDecisionId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "CommentQuestion_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "SavedView" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "workspaceId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "page" "SavedViewPage" NOT NULL,
    "query" TEXT NOT NULL,
    "position" INTEGER NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "SavedView_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "DecisionAssumption_workspaceId_state_idx" ON "DecisionAssumption"("workspaceId", "state");

-- CreateIndex
CREATE INDEX "DecisionAssumption_decisionId_position_idx" ON "DecisionAssumption"("decisionId", "position");

-- CreateIndex
CREATE INDEX "DecisionDissent_workspaceId_idx" ON "DecisionDissent"("workspaceId");

-- CreateIndex
CREATE INDEX "DecisionDissent_authorId_idx" ON "DecisionDissent"("authorId");

-- CreateIndex
CREATE UNIQUE INDEX "DecisionDissent_decisionId_authorId_key" ON "DecisionDissent"("decisionId", "authorId");

-- CreateIndex
CREATE INDEX "DecisionDissentRevision_dissentId_createdAt_idx" ON "DecisionDissentRevision"("dissentId", "createdAt");

-- CreateIndex
CREATE INDEX "DecisionLink_workspaceId_idx" ON "DecisionLink"("workspaceId");

-- CreateIndex
CREATE INDEX "DecisionLink_toId_idx" ON "DecisionLink"("toId");

-- CreateIndex
CREATE UNIQUE INDEX "DecisionLink_fromId_toId_type_key" ON "DecisionLink"("fromId", "toId", "type");

-- CreateIndex
CREATE INDEX "DecisionRevisit_decisionId_createdAt_idx" ON "DecisionRevisit"("decisionId", "createdAt");

-- CreateIndex
CREATE INDEX "DecisionOutcome_decisionId_createdAt_idx" ON "DecisionOutcome"("decisionId", "createdAt");

-- CreateIndex
CREATE UNIQUE INDEX "CommentQuestion_commentId_key" ON "CommentQuestion"("commentId");

-- CreateIndex
CREATE INDEX "CommentQuestion_workspaceId_answeredAt_idx" ON "CommentQuestion"("workspaceId", "answeredAt");

-- CreateIndex
CREATE INDEX "CommentQuestion_discussionId_answeredAt_idx" ON "CommentQuestion"("discussionId", "answeredAt");

-- CreateIndex
CREATE INDEX "CommentQuestion_askerId_idx" ON "CommentQuestion"("askerId");

-- CreateIndex
CREATE INDEX "SavedView_userId_workspaceId_position_idx" ON "SavedView"("userId", "workspaceId", "position");

-- CreateIndex
CREATE INDEX "Decision_workspaceId_revisitAt_idx" ON "Decision"("workspaceId", "revisitAt");

-- CreateIndex
CREATE INDEX "Decision_workspaceId_outcomeReviewAt_idx" ON "Decision"("workspaceId", "outcomeReviewAt");

-- CreateIndex
CREATE INDEX "Decision_workspaceId_type_status_idx" ON "Decision"("workspaceId", "type", "status");

-- CreateIndex
CREATE INDEX "Decision_workspaceId_decidedAt_idx" ON "Decision"("workspaceId", "decidedAt");

-- CreateIndex
CREATE INDEX "Decision_ownerId_idx" ON "Decision"("ownerId");

-- CreateIndex
CREATE INDEX "Decision_sourceCommentId_idx" ON "Decision"("sourceCommentId");

-- AddForeignKey
ALTER TABLE "Decision" ADD CONSTRAINT "Decision_ownerId_fkey" FOREIGN KEY ("ownerId") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Decision" ADD CONSTRAINT "Decision_sourceCommentId_fkey" FOREIGN KEY ("sourceCommentId") REFERENCES "Comment"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "DecisionAssumption" ADD CONSTRAINT "DecisionAssumption_workspaceId_decisionId_fkey" FOREIGN KEY ("workspaceId", "decisionId") REFERENCES "Decision"("workspaceId", "id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "DecisionDissent" ADD CONSTRAINT "DecisionDissent_workspaceId_decisionId_fkey" FOREIGN KEY ("workspaceId", "decisionId") REFERENCES "Decision"("workspaceId", "id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "DecisionDissent" ADD CONSTRAINT "DecisionDissent_authorId_fkey" FOREIGN KEY ("authorId") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "DecisionDissentRevision" ADD CONSTRAINT "DecisionDissentRevision_dissentId_fkey" FOREIGN KEY ("dissentId") REFERENCES "DecisionDissent"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "DecisionLink" ADD CONSTRAINT "DecisionLink_workspaceId_fromId_fkey" FOREIGN KEY ("workspaceId", "fromId") REFERENCES "Decision"("workspaceId", "id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "DecisionLink" ADD CONSTRAINT "DecisionLink_workspaceId_toId_fkey" FOREIGN KEY ("workspaceId", "toId") REFERENCES "Decision"("workspaceId", "id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "DecisionLink" ADD CONSTRAINT "DecisionLink_createdById_fkey" FOREIGN KEY ("createdById") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "DecisionRevisit" ADD CONSTRAINT "DecisionRevisit_workspaceId_decisionId_fkey" FOREIGN KEY ("workspaceId", "decisionId") REFERENCES "Decision"("workspaceId", "id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "DecisionRevisit" ADD CONSTRAINT "DecisionRevisit_actorId_fkey" FOREIGN KEY ("actorId") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "DecisionOutcome" ADD CONSTRAINT "DecisionOutcome_workspaceId_decisionId_fkey" FOREIGN KEY ("workspaceId", "decisionId") REFERENCES "Decision"("workspaceId", "id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "DecisionOutcome" ADD CONSTRAINT "DecisionOutcome_actorId_fkey" FOREIGN KEY ("actorId") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CommentQuestion" ADD CONSTRAINT "CommentQuestion_workspaceId_discussionId_fkey" FOREIGN KEY ("workspaceId", "discussionId") REFERENCES "Discussion"("workspaceId", "id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CommentQuestion" ADD CONSTRAINT "CommentQuestion_commentId_fkey" FOREIGN KEY ("commentId") REFERENCES "Comment"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CommentQuestion" ADD CONSTRAINT "CommentQuestion_askerId_fkey" FOREIGN KEY ("askerId") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CommentQuestion" ADD CONSTRAINT "CommentQuestion_answerCommentId_fkey" FOREIGN KEY ("answerCommentId") REFERENCES "Comment"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CommentQuestion" ADD CONSTRAINT "CommentQuestion_answerDecisionId_fkey" FOREIGN KEY ("answerDecisionId") REFERENCES "Decision"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SavedView" ADD CONSTRAINT "SavedView_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SavedView" ADD CONSTRAINT "SavedView_workspaceId_fkey" FOREIGN KEY ("workspaceId") REFERENCES "Workspace"("id") ON DELETE CASCADE ON UPDATE CASCADE;


-- ---------------------------------------------------------------------------
-- Hand-written: what Prisma cannot express.
-- ---------------------------------------------------------------------------

-- Search over template text (FR-16). A generated column cannot be altered,
-- so it is dropped (with its GIN index) and added again with templateText at
-- weight B beside the outcome and rationale. This rewrites "Decision" once.
ALTER TABLE "Decision" DROP COLUMN "searchVector";
ALTER TABLE "Decision" ADD COLUMN "searchVector" tsvector GENERATED ALWAYS AS (
  setweight(to_tsvector('simple', coalesce("question", '')), 'A') ||
  setweight(to_tsvector('simple', coalesce("outcome", '') || ' ' || coalesce("rationale", '') || ' ' || coalesce("templateText", '')), 'B') ||
  setweight(to_tsvector('simple', coalesce("alternatives", '') || ' ' || coalesce("followUp", '')), 'C')
) STORED;
CREATE INDEX "Decision_searchVector_idx" ON "Decision" USING GIN ("searchVector");

-- Every decision has an owner, defaulting to its creator (FR-20). Creators who
-- have left or been erased are no longer members, so those decisions get none.
-- Finalized decisions get no outcome review date here: only decisions
-- finalized after the release get the 90-day default (FR-26), so nobody is
-- flooded with reminders on release day.
UPDATE "Decision" d
SET "ownerId" = d."createdById"
WHERE d."createdById" IS NOT NULL
  AND EXISTS (
    SELECT 1 FROM "WorkspaceMember" m
    WHERE m."workspaceId" = d."workspaceId" AND m."userId" = d."createdById"
  );

-- "Disagree and commit" explains itself like an objection (the existing
-- DecisionReview_objection_note_check), with a 10 to 2,000 character reason (FR-9).
ALTER TABLE "DecisionReview" ADD CONSTRAINT "DecisionReview_disagree_note_check"
  CHECK ("state"::text <> 'DISAGREE_COMMIT' OR ("note" IS NOT NULL AND char_length(btrim("note")) BETWEEN 10 AND 2000));

-- A decision never links to itself (FR-29); a dissent says why (FR-11).
ALTER TABLE "DecisionLink" ADD CONSTRAINT "DecisionLink_distinct_check" CHECK ("fromId" <> "toId");
ALTER TABLE "DecisionDissent" ADD CONSTRAINT "DecisionDissent_body_check"
  CHECK (char_length(btrim("body")) BETWEEN 10 AND 2000);
ALTER TABLE "DecisionDissentRevision" ADD CONSTRAINT "DecisionDissentRevision_body_check"
  CHECK (char_length(btrim("body")) BETWEEN 10 AND 2000);
ALTER TABLE "DecisionDissent" ADD CONSTRAINT "DecisionDissent_editCount_check" CHECK ("editCount" >= 0);

-- Lengths and choices the validators also enforce, kept here so no writer
-- can store a value the app cannot show.
ALTER TABLE "DecisionAssumption" ADD CONSTRAINT "DecisionAssumption_text_check"
  CHECK (char_length(btrim("text")) BETWEEN 1 AND 300);
ALTER TABLE "DecisionAssumption" ADD CONSTRAINT "DecisionAssumption_position_check" CHECK ("position" BETWEEN 0 AND 9);
ALTER TABLE "Decision" ADD CONSTRAINT "Decision_sourceQuote_check"
  CHECK ("sourceQuote" IS NULL OR char_length("sourceQuote") BETWEEN 1 AND 1000);
ALTER TABLE "DecisionRevisit" ADD CONSTRAINT "DecisionRevisit_choice_check"
  CHECK ("choice" IN ('KEEP_NEXT', 'KEEP_DONE', 'SUPERSEDE'));
ALTER TABLE "DecisionOutcome" ADD CONSTRAINT "DecisionOutcome_nextStep_check"
  CHECK ("nextStep" IN ('KEEP', 'REVISIT', 'SUPERSEDE'));
ALTER TABLE "DecisionOutcome" ADD CONSTRAINT "DecisionOutcome_tooEarly_check"
  CHECK ("result" <> 'TOO_EARLY' OR "nextAt" IS NOT NULL);
ALTER TABLE "SavedView" ADD CONSTRAINT "SavedView_name_check" CHECK (char_length(btrim("name")) BETWEEN 1 AND 60);
ALTER TABLE "SavedView" ADD CONSTRAINT "SavedView_query_check" CHECK (char_length("query") <= 500);
