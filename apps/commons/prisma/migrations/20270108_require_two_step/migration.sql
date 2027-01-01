-- Required two-step sign-in (Enterprise FRD, FR-81 to FR-87). Additive: one
-- column with a constant default (no rewrite of the table) and two enum
-- values, not used in this transaction (PostgreSQL refuses a new value in the
-- transaction that adds it). Every workspace starts with the rule off.
ALTER TYPE "AuditAction" ADD VALUE 'TWO_STEP_REQUIRED';
ALTER TYPE "AuditAction" ADD VALUE 'TWO_STEP_NOT_REQUIRED';

ALTER TABLE "Workspace" ADD COLUMN "twoStepRequired" BOOLEAN NOT NULL DEFAULT false;
