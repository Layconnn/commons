import type { Prisma } from "../../app/generated/prisma/client";
import { AppError } from "../errors/app-error";

// What keeps an owner from locking themselves out (H7 FRD, FR-81, FR-85,
// FR-86). Turning the rule on, turning two-step off and handing a workspace
// on each lock the same user row before they decide, so two at once cannot
// both succeed. Order: the workspace first, then the person.

type Tx = Prisma.TransactionClient;

// The person's row, held until the transaction ends. True when two-step is on.
export async function lockTwoStep(tx: Tx, userId: string): Promise<boolean> {
  const rows = await tx.$queryRaw<{ enabled: boolean }[]>`SELECT "totpEnabledAt" IS NOT NULL AS enabled FROM "User" WHERE "id" = ${userId} FOR NO KEY UPDATE`;
  return rows[0]?.enabled ?? false;
}

// The rule as it is now; nobody changes it or the owner until the transaction ends.
export async function lockRule(tx: Tx, workspaceId: string): Promise<boolean> {
  const rows = await tx.$queryRaw<{ required: boolean }[]>`SELECT "twoStepRequired" AS required FROM "Workspace" WHERE "id" = ${workspaceId} FOR NO KEY UPDATE`;
  if (!rows[0]) throw new AppError("NOT_FOUND", "Workspace not found.");
  return rows[0].required;
}

export async function requireTwoStepOfNextOwner(tx: Tx, workspaceId: string, newOwnerId: string): Promise<void> {
  if (!(await lockRule(tx, workspaceId))) return;
  if (await lockTwoStep(tx, newOwnerId)) return;
  const person = await tx.user.findUnique({ where: { id: newOwnerId }, select: { name: true, username: true } });
  throw new AppError("CONFLICT", `${person?.name?.trim() || person?.username || "They"} must turn on two-step sign-in before they can own this workspace.`);
}

export type RequiringWorkspace = { id: string; name: string; owner: boolean };

// The workspaces of this person that require two-step, guests' included.
export async function requiringWorkspaces(db: Tx, userId: string): Promise<RequiringWorkspace[]> {
  // membership: guest-aware (the rule covers guests)
  const rows = await db.workspaceMember.findMany({
    where: { userId, workspace: { twoStepRequired: true } },
    select: { role: true, workspace: { select: { id: true, name: true } } },
    orderBy: { workspace: { name: "asc" } },
  });
  return rows.map((row) => ({ ...row.workspace, owner: row.role === "OWNER" }));
}

export async function refuseOwnersOfRequiring(db: Tx, userId: string): Promise<void> {
  const owned = (await requiringWorkspaces(db, userId)).filter((workspace) => workspace.owner);
  if (owned.length) throw new AppError("CONFLICT", `Turn off the two-step rule in ${owned.map((workspace) => workspace.name).join(", ")} first.`);
}
