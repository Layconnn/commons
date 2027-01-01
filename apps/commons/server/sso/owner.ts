import type { Prisma } from "../../app/generated/prisma/client";
import { fullMemberRole } from "../enterprise/membership";
import { AppError } from "../errors/app-error";
import type { Client } from "../services/session.service";

// What every change to domains and single sign-on shares (H7 FRD,
// Permissions: the owner's alone).
export type SsoContext = { requestId: string; origin: string; client?: (Pick<Client, "device"> & { ip: string | null }) | null };

// One change at a time per workspace, and still by the owner: ownership may
// have moved since the first check.
export async function lockForOwner(tx: Prisma.TransactionClient, workspaceId: string, userId: string): Promise<{ ssoEnabled: boolean; ssoRequired: boolean }> {
  await tx.$queryRaw`SELECT "id" FROM "Workspace" WHERE "id" = ${workspaceId} FOR NO KEY UPDATE`;
  if ((await fullMemberRole(tx, workspaceId, userId)) !== "OWNER") throw new AppError("FORBIDDEN", "Only the workspace owner can change single sign-on.");
  return tx.workspace.findUniqueOrThrow({ where: { id: workspaceId }, select: { ssoEnabled: true, ssoRequired: true } });
}
