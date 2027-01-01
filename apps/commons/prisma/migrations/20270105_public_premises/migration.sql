-- Public Premises (TDD, Data model). Additive only: new enums and enum values,
-- seven new tables, and four new nullable columns on two existing tables. No
-- backfill and no changed value: every existing decision reads as not
-- reopened, and every existing reason as not linked.
--
-- The order matters. Everything on new, empty tables comes first. The
-- statements that lock existing tables (Decision, DecisionAssumption, User)
-- are all at the end, so those locks are held only for the last moment of the
-- transaction. Decision comes before DecisionAssumption, as in the app's own
-- transactions, so the two cannot deadlock.
--
-- The values added to ActivityKind, DecisionRevisionAction and
-- NotificationType are not used here: PostgreSQL refuses a new value in the
-- transaction that adds it. Adding one does not lock the tables that use it.

-- CreateEnum
CREATE TYPE "PremiseStatus" AS ENUM ('DRAFT', 'PUBLISHED');

-- CreateEnum
CREATE TYPE "PremiseAnswer" AS ENUM ('HOLDS', 'NO_LONGER');

-- CreateEnum
CREATE TYPE "PremiseCheckKind" AS ENUM ('REPO_LICENSE', 'END_DATE', 'NPM_DEPRECATED', 'REPO_ARCHIVED');

-- CreateEnum
CREATE TYPE "PremiseCheckOutcome" AS ENUM ('UNCHANGED', 'DIFFERENT', 'UNREADABLE');

-- CreateEnum
CREATE TYPE "PremiseFindingStatus" AS ENUM ('OPEN', 'CONFIRMED', 'REJECTED');

-- CreateEnum
CREATE TYPE "ReopeningOutcome" AS ENUM ('KEPT', 'REPLACED', 'CORRECTED');

-- CreateEnum
CREATE TYPE "NoticeAnswer" AS ENUM ('RELIED', 'NOT_ABOUT');

-- AlterEnum
ALTER TYPE "ActivityKind" ADD VALUE 'DECISION_REOPENED';
ALTER TYPE "ActivityKind" ADD VALUE 'DECISION_KEPT';

-- AlterEnum
ALTER TYPE "DecisionRevisionAction" ADD VALUE 'REOPEN';
ALTER TYPE "DecisionRevisionAction" ADD VALUE 'KEEP';

-- AlterEnum
ALTER TYPE "NotificationType" ADD VALUE 'DECISION_REOPENED';
ALTER TYPE "NotificationType" ADD VALUE 'DECISION_REOPENING_CORRECTED';

-- CreateTable
CREATE TABLE "Premise" (
    "id" TEXT NOT NULL,
    "number" INTEGER NOT NULL,
    "status" "PremiseStatus" NOT NULL DEFAULT 'DRAFT',
    "answer" "PremiseAnswer" NOT NULL,
    "statement" TEXT NOT NULL,
    "content" JSONB NOT NULL,
    "contentHash" TEXT NOT NULL,
    "sourceUrl" TEXT NOT NULL,
    "checkKind" "PremiseCheckKind",
    "checkTarget" JSONB,
    "baseline" JSONB,
    "changedOn" TIMESTAMP(3),
    "lastCheckedAt" TIMESTAMP(3),
    "lastAttemptDay" TIMESTAMP(3),
    "snoozedUntil" TIMESTAMP(3),
    "matchingOn" BOOLEAN NOT NULL DEFAULT true,
    "publishedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "Premise_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "PremiseCheck" (
    "id" TEXT NOT NULL,
    "premiseId" TEXT NOT NULL,
    "outcome" "PremiseCheckOutcome" NOT NULL,
    "observed" JSONB,
    "problem" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "PremiseCheck_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "PremiseFinding" (
    "id" TEXT NOT NULL,
    "premiseId" TEXT NOT NULL,
    "status" "PremiseFindingStatus" NOT NULL DEFAULT 'OPEN',
    "before" JSONB NOT NULL,
    "observed" JSONB NOT NULL,
    "settledAt" TIMESTAMP(3),
    "settledById" TEXT,
    "rejectReason" TEXT,
    "note" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "PremiseFinding_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "PremiseChange" (
    "id" TEXT NOT NULL,
    "premiseId" TEXT NOT NULL,
    "findingId" TEXT,
    "fromAnswer" "PremiseAnswer" NOT NULL,
    "toAnswer" "PremiseAnswer" NOT NULL,
    "changedOn" TIMESTAMP(3) NOT NULL,
    "summary" TEXT NOT NULL,
    "sourceUrl" TEXT NOT NULL,
    "confirmedById" TEXT,
    "confirmedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "fanOutAt" TIMESTAMP(3) NOT NULL,
    "fanOutDoneAt" TIMESTAMP(3),
    "correctedAt" TIMESTAMP(3),
    "correctedById" TEXT,
    "correction" TEXT,
    "correctionDoneAt" TIMESTAMP(3),

    CONSTRAINT "PremiseChange_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "PremiseEvent" (
    "id" TEXT NOT NULL,
    "premiseId" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "actorId" TEXT,
    "actorLabel" TEXT NOT NULL,
    "detail" JSONB NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "PremiseEvent_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "DecisionReopening" (
    "id" TEXT NOT NULL,
    "workspaceId" TEXT NOT NULL,
    "decisionId" TEXT NOT NULL,
    "premiseId" TEXT NOT NULL,
    "premiseChangeId" TEXT,
    "cause" TEXT NOT NULL,
    "openedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "closedAt" TIMESTAMP(3),
    "outcome" "ReopeningOutcome",
    "closedById" TEXT,
    "closedByLabel" TEXT,
    "reason" TEXT,

    CONSTRAINT "DecisionReopening_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "DecisionPremiseNotice" (
    "id" TEXT NOT NULL,
    "workspaceId" TEXT NOT NULL,
    "decisionId" TEXT NOT NULL,
    "premiseId" TEXT NOT NULL,
    "field" TEXT NOT NULL,
    "matched" TEXT NOT NULL,
    "answer" "NoticeAnswer",
    "note" TEXT,
    "answeredById" TEXT,
    "answeredByLabel" TEXT,
    "answeredAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "DecisionPremiseNotice_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "Premise_number_key" ON "Premise"("number");

-- CreateIndex
CREATE INDEX "Premise_status_answer_number_idx" ON "Premise"("status", "answer", "number");

-- CreateIndex
CREATE INDEX "Premise_status_lastAttemptDay_idx" ON "Premise"("status", "lastAttemptDay");

-- CreateIndex
CREATE INDEX "PremiseCheck_premiseId_createdAt_idx" ON "PremiseCheck"("premiseId", "createdAt");

-- CreateIndex
CREATE INDEX "PremiseCheck_createdAt_idx" ON "PremiseCheck"("createdAt");

-- CreateIndex
CREATE INDEX "PremiseFinding_status_createdAt_idx" ON "PremiseFinding"("status", "createdAt");

-- CreateIndex
CREATE INDEX "PremiseFinding_premiseId_createdAt_idx" ON "PremiseFinding"("premiseId", "createdAt");

-- CreateIndex
CREATE INDEX "PremiseFinding_settledById_idx" ON "PremiseFinding"("settledById");

-- CreateIndex
CREATE UNIQUE INDEX "PremiseChange_findingId_key" ON "PremiseChange"("findingId");

-- CreateIndex
CREATE INDEX "PremiseChange_premiseId_confirmedAt_idx" ON "PremiseChange"("premiseId", "confirmedAt");

-- CreateIndex
CREATE INDEX "PremiseChange_fanOutDoneAt_fanOutAt_idx" ON "PremiseChange"("fanOutDoneAt", "fanOutAt");

-- CreateIndex
CREATE INDEX "PremiseEvent_premiseId_createdAt_idx" ON "PremiseEvent"("premiseId", "createdAt");

-- CreateIndex
CREATE INDEX "DecisionReopening_workspaceId_closedAt_idx" ON "DecisionReopening"("workspaceId", "closedAt");

-- CreateIndex
CREATE INDEX "DecisionReopening_decisionId_closedAt_idx" ON "DecisionReopening"("decisionId", "closedAt");

-- CreateIndex
CREATE INDEX "DecisionReopening_premiseId_idx" ON "DecisionReopening"("premiseId");

-- CreateIndex
CREATE INDEX "DecisionReopening_premiseChangeId_idx" ON "DecisionReopening"("premiseChangeId");

-- CreateIndex
CREATE INDEX "DecisionReopening_closedById_idx" ON "DecisionReopening"("closedById");

-- CreateIndex
CREATE UNIQUE INDEX "DecisionReopening_decisionId_premiseChangeId_key" ON "DecisionReopening"("decisionId", "premiseChangeId");

-- CreateIndex
CREATE INDEX "DecisionPremiseNotice_premiseId_answer_idx" ON "DecisionPremiseNotice"("premiseId", "answer");

-- CreateIndex
CREATE INDEX "DecisionPremiseNotice_answeredById_idx" ON "DecisionPremiseNotice"("answeredById");

-- CreateIndex
CREATE UNIQUE INDEX "DecisionPremiseNotice_decisionId_premiseId_key" ON "DecisionPremiseNotice"("decisionId", "premiseId");

-- AddForeignKey
ALTER TABLE "PremiseCheck" ADD CONSTRAINT "PremiseCheck_premiseId_fkey" FOREIGN KEY ("premiseId") REFERENCES "Premise"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PremiseFinding" ADD CONSTRAINT "PremiseFinding_premiseId_fkey" FOREIGN KEY ("premiseId") REFERENCES "Premise"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PremiseChange" ADD CONSTRAINT "PremiseChange_premiseId_fkey" FOREIGN KEY ("premiseId") REFERENCES "Premise"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PremiseEvent" ADD CONSTRAINT "PremiseEvent_premiseId_fkey" FOREIGN KEY ("premiseId") REFERENCES "Premise"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "DecisionReopening" ADD CONSTRAINT "DecisionReopening_premiseId_fkey" FOREIGN KEY ("premiseId") REFERENCES "Premise"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "DecisionReopening" ADD CONSTRAINT "DecisionReopening_premiseChangeId_fkey" FOREIGN KEY ("premiseChangeId") REFERENCES "PremiseChange"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "DecisionPremiseNotice" ADD CONSTRAINT "DecisionPremiseNotice_premiseId_fkey" FOREIGN KEY ("premiseId") REFERENCES "Premise"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- CHECKs and partial unique indexes Prisma cannot express, on the new tables.

-- At most one open finding for each premise (FR-13).
CREATE UNIQUE INDEX "PremiseFinding_one_open_key" ON "PremiseFinding"("premiseId") WHERE "status" = 'OPEN';

-- "decisionId, premiseChangeId" is unique, but a unique index treats NULLs as
-- different: this covers a premise that was already false when imported.
CREATE UNIQUE INDEX "DecisionReopening_imported_key" ON "DecisionReopening"("decisionId", "premiseId") WHERE "premiseChangeId" IS NULL;

ALTER TABLE "Premise" ADD CONSTRAINT "Premise_number_check" CHECK ("number" >= 1);
ALTER TABLE "Premise" ADD CONSTRAINT "Premise_statement_check" CHECK (char_length(btrim("statement")) >= 1);
ALTER TABLE "Premise" ADD CONSTRAINT "Premise_sourceUrl_check" CHECK ("sourceUrl" LIKE 'https://%');
ALTER TABLE "Premise" ADD CONSTRAINT "Premise_published_check" CHECK ("status" <> 'PUBLISHED' OR "publishedAt" IS NOT NULL);

ALTER TABLE "PremiseFinding" ADD CONSTRAINT "PremiseFinding_settled_check" CHECK (("status" = 'OPEN') = ("settledAt" IS NULL));
ALTER TABLE "PremiseFinding" ADD CONSTRAINT "PremiseFinding_reject_check"
  CHECK ("status" <> 'REJECTED' OR ("rejectReason" IS NOT NULL AND "rejectReason" IN ('WORDING', 'STILL_TRUE', 'MISREAD')));

ALTER TABLE "PremiseChange" ADD CONSTRAINT "PremiseChange_answer_check" CHECK ("fromAnswer" <> "toAnswer");
ALTER TABLE "PremiseChange" ADD CONSTRAINT "PremiseChange_summary_check" CHECK (char_length(btrim("summary")) >= 1);
ALTER TABLE "PremiseChange" ADD CONSTRAINT "PremiseChange_sourceUrl_check" CHECK ("sourceUrl" LIKE 'https://%');
ALTER TABLE "PremiseChange" ADD CONSTRAINT "PremiseChange_hold_check" CHECK ("fanOutAt" >= "confirmedAt");
ALTER TABLE "PremiseChange" ADD CONSTRAINT "PremiseChange_correction_check" CHECK (("correctedAt" IS NULL) = ("correction" IS NULL));

ALTER TABLE "DecisionReopening" ADD CONSTRAINT "DecisionReopening_closed_check" CHECK (("closedAt" IS NULL) = ("outcome" IS NULL));
ALTER TABLE "DecisionReopening" ADD CONSTRAINT "DecisionReopening_kept_check"
  CHECK ("outcome" IS DISTINCT FROM 'KEPT' OR ("reason" IS NOT NULL AND char_length(btrim("reason")) BETWEEN 1 AND 2000));

ALTER TABLE "DecisionPremiseNotice" ADD CONSTRAINT "DecisionPremiseNotice_matched_check" CHECK (char_length("matched") <= 120);
ALTER TABLE "DecisionPremiseNotice" ADD CONSTRAINT "DecisionPremiseNotice_answered_check" CHECK (("answer" IS NULL) = ("answeredAt" IS NULL));
ALTER TABLE "DecisionPremiseNotice" ADD CONSTRAINT "DecisionPremiseNotice_note_check"
  CHECK ("answer" IS DISTINCT FROM 'RELIED' OR ("note" IS NOT NULL AND char_length(btrim("note")) BETWEEN 1 AND 500));

-- From here on, existing tables. Only nullable columns without a default, so
-- no row is rewritten. The foreign key comes with its new, empty column, which
-- spares the scan that checks existing rows. The two partial indexes start
-- empty; the schema lists them without their condition, which Prisma does not
-- compare. The unique index stays whole, because upserts name its columns.

-- AlterTable
ALTER TABLE "Decision" ADD COLUMN     "reopenedAt" TIMESTAMP(3);

-- CreateIndex
CREATE INDEX "Decision_workspaceId_reopenedAt_idx" ON "Decision"("workspaceId", "reopenedAt") WHERE "reopenedAt" IS NOT NULL;

-- AlterTable
ALTER TABLE "DecisionAssumption" ADD COLUMN     "acknowledgedAt" TIMESTAMP(3),
ADD COLUMN     "failedByChangeId" TEXT,
ADD COLUMN     "premiseId" TEXT CONSTRAINT "DecisionAssumption_premiseId_fkey" REFERENCES "Premise"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- CreateIndex
CREATE INDEX "DecisionAssumption_premiseId_state_idx" ON "DecisionAssumption"("premiseId", "state") WHERE "premiseId" IS NOT NULL;

-- CreateIndex
CREATE UNIQUE INDEX "DecisionAssumption_decisionId_premiseId_key" ON "DecisionAssumption"("decisionId", "premiseId");

-- A reason that holds was neither failed by a change nor relied on anyway
-- (FR-30, FR-36). True of every existing row: both columns are new and null.
ALTER TABLE "DecisionAssumption" ADD CONSTRAINT "DecisionAssumption_holding_check"
  CHECK ("state" <> 'HOLDING' OR ("acknowledgedAt" IS NULL AND "failedByChangeId" IS NULL));

-- AddForeignKey
ALTER TABLE "DecisionReopening" ADD CONSTRAINT "DecisionReopening_workspaceId_decisionId_fkey" FOREIGN KEY ("workspaceId", "decisionId") REFERENCES "Decision"("workspaceId", "id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "DecisionPremiseNotice" ADD CONSTRAINT "DecisionPremiseNotice_workspaceId_decisionId_fkey" FOREIGN KEY ("workspaceId", "decisionId") REFERENCES "Decision"("workspaceId", "id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PremiseFinding" ADD CONSTRAINT "PremiseFinding_settledById_fkey" FOREIGN KEY ("settledById") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "DecisionReopening" ADD CONSTRAINT "DecisionReopening_closedById_fkey" FOREIGN KEY ("closedById") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "DecisionPremiseNotice" ADD CONSTRAINT "DecisionPremiseNotice_answeredById_fkey" FOREIGN KEY ("answeredById") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;
