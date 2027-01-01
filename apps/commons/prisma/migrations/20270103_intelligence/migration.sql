-- Intelligence (H6 TDD, Data model). Additive only: new enums and enum values,
-- new columns with defaults or nullable, new tables and indexes, and CHECKs on
-- the new columns and tables (NFR-1). No backfill: every workspace starts with
-- AI off (aiEnabled false, no terms accepted), every member's preferences
-- default to on, and visits start on first activity (FR-17 fallback).
-- Existing rows read unchanged.
--
-- The enum values added to existing types (DECISION_CONFLICT, AI_ENABLED,
-- AI_DISABLED) are not used by any statement here (PostgreSQL refuses a new
-- value in the transaction that adds it).

-- CreateEnum
CREATE TYPE "AiFeature" AS ENUM ('CATCH_UP', 'ASK', 'DRAFT', 'CHECK', 'DIGEST');

-- CreateEnum
CREATE TYPE "AiOutcome" AS ENUM ('OK', 'NOT_FOUND', 'CACHED', 'LIMITED', 'BUSY', 'UNAVAILABLE', 'INVALID', 'ERROR');

-- CreateEnum
CREATE TYPE "AiRating" AS ENUM ('HELPFUL', 'NOT_HELPFUL');

-- CreateEnum
CREATE TYPE "AiFeedbackReason" AS ENUM ('WRONG', 'MISSING_SOURCE', 'NOT_USEFUL', 'OTHER');

-- CreateEnum
CREATE TYPE "DecisionCheckVerdict" AS ENUM ('DUPLICATE', 'CONTRADICTS', 'RELATED', 'UNRELATED');

-- AlterEnum
ALTER TYPE "NotificationType" ADD VALUE 'DECISION_CONFLICT';

-- AlterEnum
ALTER TYPE "ActivityKind" ADD VALUE 'AI_ENABLED';
ALTER TYPE "ActivityKind" ADD VALUE 'AI_DISABLED';

-- AlterTable
ALTER TABLE "Workspace" ADD COLUMN     "aiChangedAt" TIMESTAMP(3),
ADD COLUMN     "aiChangedById" TEXT,
ADD COLUMN     "aiEnabled" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "aiTermsVersion" TEXT;

-- AlterTable
ALTER TABLE "WorkspaceMember" ADD COLUMN     "catchUpFrom" TIMESTAMP(3),
ADD COLUMN     "lastActiveAt" TIMESTAMP(3);

-- AlterTable
ALTER TABLE "Decision" ADD COLUMN     "aiAssisted" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "checkCandidates" INTEGER,
ADD COLUMN     "checkedAt" TIMESTAMP(3),
ADD COLUMN     "checkedVersion" INTEGER;

-- AlterTable
ALTER TABLE "UserPreference" ADD COLUMN     "aiDigest" BOOLEAN NOT NULL DEFAULT true,
ADD COLUMN     "aiFeatures" BOOLEAN NOT NULL DEFAULT true;

-- CreateTable
CREATE TABLE "AiUsage" (
    "id" BIGSERIAL NOT NULL,
    "workspaceId" TEXT NOT NULL,
    "userId" TEXT,
    "feature" "AiFeature" NOT NULL,
    "model" TEXT NOT NULL,
    "inputTokens" INTEGER NOT NULL DEFAULT 0,
    "outputTokens" INTEGER NOT NULL DEFAULT 0,
    "sourceCount" INTEGER NOT NULL DEFAULT 0,
    "outcome" "AiOutcome" NOT NULL,
    "latencyMs" INTEGER NOT NULL DEFAULT 0,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "AiUsage_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "AiCache" (
    "id" TEXT NOT NULL,
    "key" TEXT NOT NULL,
    "workspaceId" TEXT NOT NULL,
    "userId" TEXT,
    "feature" "AiFeature" NOT NULL,
    "output" JSONB NOT NULL,
    "sources" JSONB NOT NULL,
    "sourceHash" TEXT NOT NULL,
    "usageId" BIGINT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "expiresAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "AiCache_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "AiFeedback" (
    "id" TEXT NOT NULL,
    "usageId" BIGINT NOT NULL,
    "userId" TEXT,
    "workspaceId" TEXT NOT NULL,
    "feature" "AiFeature" NOT NULL,
    "rating" "AiRating" NOT NULL,
    "reason" "AiFeedbackReason",
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "AiFeedback_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "DecisionCheck" (
    "id" TEXT NOT NULL,
    "workspaceId" TEXT NOT NULL,
    "decisionId" TEXT NOT NULL,
    "candidateId" TEXT NOT NULL,
    "verdict" "DecisionCheckVerdict" NOT NULL,
    "reason" TEXT NOT NULL,
    "citations" JSONB NOT NULL,
    "decisionVersion" INTEGER NOT NULL,
    "candidateVersion" INTEGER NOT NULL,
    "acknowledgedAt" TIMESTAMP(3),
    "acknowledgedById" TEXT,
    "dismissedAt" TIMESTAMP(3),
    "dismissedById" TEXT,
    "notifiedAt" TIMESTAMP(3),
    "usageId" BIGINT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "DecisionCheck_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "AiUsage_workspaceId_createdAt_idx" ON "AiUsage"("workspaceId", "createdAt");

-- CreateIndex
CREATE INDEX "AiUsage_userId_createdAt_idx" ON "AiUsage"("userId", "createdAt");

-- CreateIndex
CREATE INDEX "AiUsage_createdAt_idx" ON "AiUsage"("createdAt");

-- CreateIndex
CREATE UNIQUE INDEX "AiCache_key_key" ON "AiCache"("key");

-- CreateIndex
CREATE INDEX "AiCache_workspaceId_feature_idx" ON "AiCache"("workspaceId", "feature");

-- CreateIndex
CREATE INDEX "AiCache_userId_workspaceId_idx" ON "AiCache"("userId", "workspaceId");

-- CreateIndex
CREATE INDEX "AiCache_expiresAt_idx" ON "AiCache"("expiresAt");

-- CreateIndex
CREATE INDEX "AiFeedback_workspaceId_createdAt_idx" ON "AiFeedback"("workspaceId", "createdAt");

-- CreateIndex
CREATE UNIQUE INDEX "AiFeedback_usageId_userId_key" ON "AiFeedback"("usageId", "userId");

-- CreateIndex
CREATE INDEX "DecisionCheck_candidateId_idx" ON "DecisionCheck"("candidateId");

-- CreateIndex
CREATE INDEX "DecisionCheck_workspaceId_createdAt_idx" ON "DecisionCheck"("workspaceId", "createdAt");

-- CreateIndex
CREATE UNIQUE INDEX "DecisionCheck_decisionId_candidateId_key" ON "DecisionCheck"("decisionId", "candidateId");

-- AddForeignKey
ALTER TABLE "AiUsage" ADD CONSTRAINT "AiUsage_workspaceId_fkey" FOREIGN KEY ("workspaceId") REFERENCES "Workspace"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AiUsage" ADD CONSTRAINT "AiUsage_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AiCache" ADD CONSTRAINT "AiCache_workspaceId_fkey" FOREIGN KEY ("workspaceId") REFERENCES "Workspace"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AiCache" ADD CONSTRAINT "AiCache_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AiFeedback" ADD CONSTRAINT "AiFeedback_usageId_fkey" FOREIGN KEY ("usageId") REFERENCES "AiUsage"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AiFeedback" ADD CONSTRAINT "AiFeedback_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "DecisionCheck" ADD CONSTRAINT "DecisionCheck_decisionId_fkey" FOREIGN KEY ("decisionId") REFERENCES "Decision"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "DecisionCheck" ADD CONSTRAINT "DecisionCheck_candidateId_fkey" FOREIGN KEY ("candidateId") REFERENCES "Decision"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- CHECKs Prisma cannot express (TDD, Data model).
-- A workspace with AI on has accepted a terms version (FR-2, FR-3). Existing
-- rows have aiEnabled false, so the constraint holds without a scan concern.
ALTER TABLE "Workspace" ADD CONSTRAINT "Workspace_ai_terms_check"
  CHECK (NOT "aiEnabled" OR "aiTermsVersion" IS NOT NULL);

-- Usage counts are never negative (FR-7).
ALTER TABLE "AiUsage" ADD CONSTRAINT "AiUsage_counts_check"
  CHECK ("inputTokens" >= 0 AND "outputTokens" >= 0 AND "sourceCount" >= 0 AND "latencyMs" >= 0);

-- A decision is never checked against itself, and the reason stays short (FR-38).
ALTER TABLE "DecisionCheck" ADD CONSTRAINT "DecisionCheck_distinct_check"
  CHECK ("decisionId" <> "candidateId");
ALTER TABLE "DecisionCheck" ADD CONSTRAINT "DecisionCheck_reason_length_check"
  CHECK (char_length("reason") <= 240);
