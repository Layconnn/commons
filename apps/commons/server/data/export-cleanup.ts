import type { Prisma } from "../../app/generated/prisma/client";

// A deleted workspace's export files go to the clean-up queue, as its
// attachments do. Call in the deletion's transaction.
export async function queueWorkspaceExportFiles(tx: Prisma.TransactionClient, workspaceId: string): Promise<void> {
  const rows = await tx.workspaceExport.findMany({ where: { workspaceId, storageKey: { not: null } }, select: { storageKey: true } });
  if (rows.length) await tx.deletedFile.createMany({ data: rows.map((row) => ({ key: row.storageKey! })), skipDuplicates: true });
}
