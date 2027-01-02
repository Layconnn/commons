import { createHash } from "node:crypto";

import {
  columnTemplateKeys,
  DECISION_TEMPLATES,
  normalizeTemplateFields,
  requiredTemplateKey,
  templateFieldProblems,
  type DecisionType,
} from "@repo/validators/decision";
import { Prisma, type WorkspaceRole } from "../../app/generated/prisma/client";

import { AppError } from "../errors/app-error";
import { emitLive } from "../live/publish";
import { fullMemberWhere } from "../enterprise/membership";
import { notHeldSql } from "../two-step/context";

// Shared by the decision services (decision, decisionDetails and the H2 rows
// that write decision revisions): locking, membership, revision snapshots
// and the signature depth field rules (signature depth TDD, Data model).

export type Tx = Prisma.TransactionClient;

export function actorLabel(user: { name: string | null; username: string }) {
  return user.name?.trim() || user.username;
}

export function hash(parts: unknown[]) {
  return createHash("sha256").update(JSON.stringify(parts)).digest("hex");
}

// Orders a change against review requests, answers and other changes, which
// lock the same row.
export async function lockDecision(tx: Tx, workspaceId: string, decisionId: string) {
  await tx.$queryRaw`
    SELECT "id" FROM "Decision"
    WHERE "workspaceId" = ${workspaceId} AND "id" = ${decisionId} AND "deletedAt" IS NULL
    FOR UPDATE
  `;
}

export async function requireMutationMember(tx: Tx, workspaceId: string, userId: string): Promise<WorkspaceRole> {
  // Hold the membership row through commit so removal and a decision mutation
  // have a clear order; an already removed member cannot commit a mutation.
  const rows = await tx.$queryRaw<Array<{ role: WorkspaceRole }>>`
    SELECT "role" FROM "WorkspaceMember" -- membership: full
    WHERE "workspaceId" = ${workspaceId} AND "userId" = ${userId} AND "role" <> 'GUEST' AND ${notHeldSql(userId, Prisma.sql`"workspaceId"`)}
    FOR SHARE
  `;
  if (!rows[0]) throw new AppError("NOT_FOUND", "Decision not found.");
  return rows[0].role;
}

// A member who can own a decision: in the workspace now (FR-20).
export async function requireOwnerCandidate(tx: Tx, workspaceId: string, ownerId: string) {
  const member = await tx.workspaceMember.findFirst({
    where: fullMemberWhere(workspaceId, ownerId),
    select: { id: true },
  });
  if (!member) throw new AppError("BAD_REQUEST", "The owner must be a member of this workspace.");
}

// A removed member stops owning the workspace's decisions (FR-20). Called in
// the removal's transaction beside withdrawReviewsForMember. Not a steward's
// edit, so no revision: earlier revisions keep the owner's name, and the
// record reads "No owner" until a steward chooses one. Open records and lists
// refresh through one notice for the workspace.
export async function clearOwnerForMember(tx: Tx, workspaceId: string, memberId: string) {
  const { count } = await tx.decision.updateMany({ where: { workspaceId, ownerId: memberId }, data: { ownerId: null } });
  if (count) emitLive({ k: "decision.edited", w: workspaceId });
  return count;
}

// ---------------------------------------------------------------------------
// Dates: a chosen day is stored at 00:00 UTC (TDD, Data model).
// ---------------------------------------------------------------------------

const DAY_MS = 86_400_000;

export function startOfUtcDay(now: Date): Date {
  return new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));
}

export function addUtcDays(day: Date, days: number): Date {
  return new Date(day.getTime() + days * DAY_MS);
}

export function dayFromInput(value: string): Date {
  return new Date(`${value}T00:00:00.000Z`);
}

// Days earlier than today in every time zone are refused. The form offers
// tomorrow at the earliest (FR-22); today in UTC is accepted so members ahead
// of UTC are not refused their own tomorrow.
export function futureDay(value: string | null | undefined, now = new Date()): Date | null | undefined {
  if (value === undefined || value === null) return value;
  const day = dayFromInput(value);
  if (day.getTime() < startOfUtcDay(now).getTime()) throw new AppError("BAD_REQUEST", "Choose a date from tomorrow on.");
  return day;
}

// The default outcome review: 90 days after finalizing (FR-26).
export const OUTCOME_REVIEW_DEFAULT_DAYS = 90;

// ---------------------------------------------------------------------------
// Template fields (FR-13 to FR-15)
// ---------------------------------------------------------------------------

export function readTemplateFields(value: unknown): Record<string, string> | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const entries = Object.entries(value as Record<string, unknown>).filter((entry): entry is [string, string] => typeof entry[1] === "string");
  return entries.length ? Object.fromEntries(entries) : null;
}

// Refuses unknown keys and over-long values for the type (FR-14).
export function assertTemplateFields(type: DecisionType, fields: Record<string, string> | null | undefined) {
  const problem = templateFieldProblems(type, fields)[0];
  if (problem) throw new AppError("BAD_REQUEST", problem.message);
}

// Refuses text in a column the type has no place for.
export function assertColumnsFitType(type: DecisionType, columns: { rationale?: string | null; alternatives?: string | null; followUp?: string | null }) {
  const allowed = new Set<string>(columnTemplateKeys(type));
  for (const key of ["rationale", "alternatives", "followUp"] as const) {
    if (columns[key] && !allowed.has(key)) throw new AppError("BAD_REQUEST", `This type has no ${key} field.`);
  }
}

// The type's required field must have text (FR-14). GENERAL marks none.
export function assertRequiredField(type: DecisionType, fields: Record<string, string> | null) {
  const required = requiredTemplateKey(type);
  if (required && !fields?.[required]?.trim()) {
    const label = DECISION_TEMPLATES[type].find((item) => item.key === required)?.label ?? required;
    throw new AppError("BAD_REQUEST", `${label} is required for this type.`);
  }
}

export { normalizeTemplateFields };

// Json columns: null is stored as SQL NULL.
export function jsonOrNull(value: unknown): Prisma.InputJsonValue | typeof Prisma.DbNull {
  return value === null || value === undefined ? Prisma.DbNull : (value as Prisma.InputJsonValue);
}

// ---------------------------------------------------------------------------
// Revision snapshots (FR-42): every revision holds the full record.
// ---------------------------------------------------------------------------

export type AssumptionSnapshot = { id: string; text: string; state: "HOLDING" | "FAILED"; note: string | null };

// The decision as it is now inside the transaction, as revision data. Call
// after the change and pass the result to decisionRevision.create.
export async function revisionSnapshot(tx: Tx, decisionId: string) {
  const [record, assumptions, files] = await Promise.all([
    tx.decision.findUniqueOrThrow({
      where: { id: decisionId },
      select: {
        question: true, outcome: true, rationale: true, alternatives: true, followUp: true, status: true,
        type: true, templateFields: true, optionsMatrix: true, confidence: true, reversibility: true,
        ownerId: true, revisitAt: true, outcomeReviewAt: true,
        owner: { select: { name: true, username: true } },
      },
    }),
    tx.decisionAssumption.findMany({ where: { decisionId }, orderBy: { position: "asc" }, select: { id: true, text: true, state: true, note: true } }),
    tx.attachment.findMany({ where: { decisionId }, orderBy: { position: "asc" }, select: { fileName: true } }),
  ]);
  const { owner, templateFields, optionsMatrix, ...fields } = record;
  return {
    ...fields,
    templateFields: jsonOrNull(templateFields),
    optionsMatrix: jsonOrNull(optionsMatrix),
    ownerLabel: owner ? actorLabel(owner) : null,
    assumptions: assumptions.length ? (assumptions satisfies AssumptionSnapshot[]) as Prisma.InputJsonValue : Prisma.DbNull,
    fileNames: files.map((file) => file.fileName),
  };
}
