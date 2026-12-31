import type { Prisma } from "../../app/generated/prisma/client";

import { proposePrefix } from "../../lib/work/keys";
import { AppError } from "../errors/app-error";

type Tx = Prisma.TransactionClient;

// Task and decision numbers (work FRD, FR-2, FR-71). Each takes the next value
// of its workspace counter in the caller's transaction: the counter row stays
// locked until commit, so concurrent creates in one workspace queue up and
// numbers are never skipped or used twice. A rolled-back create gives its
// number back with the rollback.

// The next task number, and the workspace's prefix, which the first task sets
// from the workspace name (FR-2).
export async function nextTaskNumber(tx: Tx, workspaceId: string): Promise<{ number: number; prefix: string }> {
  const workspace = await tx.workspace.findUnique({ where: { id: workspaceId }, select: { name: true, taskPrefix: true } });
  if (!workspace) throw new AppError("NOT_FOUND", "Workspace not found.");
  const proposed = workspace.taskPrefix ?? proposePrefix(workspace.name);
  const rows = await tx.$queryRaw<{ taskCounter: number; taskPrefix: string }[]>`
    UPDATE "Workspace"
    SET "taskCounter" = "taskCounter" + 1, "taskPrefix" = coalesce("taskPrefix", ${proposed})
    WHERE "id" = ${workspaceId}
    RETURNING "taskCounter", "taskPrefix"`;
  const row = rows[0];
  if (!row) throw new AppError("NOT_FOUND", "Workspace not found.");
  return { number: row.taskCounter, prefix: row.taskPrefix };
}

// The next decision number. decisionService.create calls it; inserts that
// leave the number empty are numbered by the database from the same counter
// (migration 20270102_work).
export async function nextDecisionNumber(tx: Tx, workspaceId: string): Promise<number> {
  const rows = await tx.$queryRaw<{ decisionCounter: number }[]>`
    UPDATE "Workspace" SET "decisionCounter" = "decisionCounter" + 1
    WHERE "id" = ${workspaceId}
    RETURNING "decisionCounter"`;
  const row = rows[0];
  if (!row) throw new AppError("NOT_FOUND", "Workspace not found.");
  return row.decisionCounter;
}
