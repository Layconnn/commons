import * as Y from "yjs";

import { Prisma } from "../../app/generated/prisma/client";
import { pageFragment } from "../../lib/pages/schema";
import { prisma } from "../db/prisma";
import { captureError } from "../observability/sentry";
import { mapInlineNodes } from "./doc-edit";
import { editPageDoc, loadDoc } from "./doc-store";
import { derivePage } from "./derive";
import { compressState, decompressState } from "./versions";

// Knowledge at account erasure (knowledge FRD, FR-74; TDD, row 12; NFR-13).
// Pages the person created stay in their workspaces with the creator shown
// as "Former member"; their private pages (and what is inside them) are
// purged; their page comments stay as "Former member"; they leave version
// authors, page editors and action-item owners; and every mention of them in
// page content is rewritten to read "Former member" through the document
// store (a server edit, stored and relayed like any change, then derived so
// open pages refetch on page.content), with the page's log folded into its
// snapshot and its kept versions rewritten too, so the old name is not left
// in the page's history.

type Tx = Prisma.TransactionClient;

// The pages whose content may name the person: a mention or an action item
// on record, or a page in one of their workspaces not yet derived (its
// references may be behind). Read before the erasure transaction.
export async function pagesNamingMember(userId: string, workspaceIds: readonly string[]): Promise<string[]> {
  const [references, tasks, pending] = await Promise.all([
    prisma.pageReference.findMany({ where: { kind: "MENTION", targetUserId: userId }, select: { pageId: true }, distinct: ["pageId"] }),
    prisma.pageTask.findMany({ where: { OR: [{ assigneeId: userId }, { notifiedAssigneeId: userId }] }, select: { pageId: true }, distinct: ["pageId"] }),
    workspaceIds.length
      ? prisma.$queryRaw<{ id: string }[]>`SELECT "id" FROM "Page" WHERE "workspaceId" = ANY(${[...workspaceIds]}::text[]) AND "derivedSeq" < "lastSeq"`
      : Promise.resolve([] as { id: string }[]),
  ]);
  return [...new Set([...references.map((row) => row.pageId), ...tasks.map((row) => row.pageId), ...pending.map((row) => row.id)])];
}

// Inside the erasure transaction, after the user row reads "Former member".
export async function erasePagesForMember(tx: Tx, userId: string, label: string): Promise<void> {
  // Private pages go, with their subpages, rows, history, comments and files
  // (cascades; files through the DeletedFile trigger).
  await tx.page.deleteMany({ where: { createdById: userId, access: "PRIVATE" } });
  // Names copied next to content.
  await tx.page.updateMany({ where: { createdById: userId }, data: { createdByLabel: label } });
  await tx.page.updateMany({ where: { lastEditedById: userId }, data: { lastEditedLabel: label } });
  await tx.page.updateMany({ where: { verifiedById: userId }, data: { verifiedByLabel: label } });
  await tx.page.updateMany({ where: { archivedById: userId }, data: { archivedById: null } });
  await tx.pageCommentThread.updateMany({ where: { createdById: userId }, data: { createdByLabel: label } });
  await tx.pageCommentThread.updateMany({ where: { resolvedById: userId }, data: { resolvedByLabel: label } });
  await tx.pageComment.updateMany({ where: { authorId: userId }, data: { authorLabel: label } });
  await tx.pageVersion.updateMany({ where: { createdById: userId }, data: { createdByLabel: label } });
  // Out of version authors, pending authors and edited-since-verified lists.
  await tx.$executeRaw`
    UPDATE "PageVersion" SET
      "editorLabels" = ARRAY(SELECT t.label FROM unnest("editorIds", "editorLabels") WITH ORDINALITY AS t(id, label, n) WHERE t.id IS DISTINCT FROM ${userId} ORDER BY t.n),
      "editorIds" = array_remove("editorIds", ${userId})
    WHERE ${userId} = ANY("editorIds")`;
  await tx.$executeRaw`
    UPDATE "Page" SET
      "pendingEditorIds" = array_remove("pendingEditorIds", ${userId}),
      "editorsSinceVerified" = array_remove("editorsSinceVerified", ${userId})
    WHERE ${userId} = ANY("pendingEditorIds") OR ${userId} = ANY("editorsSinceVerified")`;
  // Page editor rows went with the memberships (cascade); who added others stays unnamed.
  await tx.pageEditor.updateMany({ where: { addedById: userId }, data: { addedById: null } });
  await tx.databaseView.updateMany({ where: { createdById: userId }, data: { createdById: null } });
  // Their edits stay in the log without them.
  await tx.pageUpdate.updateMany({ where: { userId }, data: { userId: null } });
  // Action items lose their owner; mentions leave the projection (the
  // content rewrite below keeps it that way on the next derive).
  await tx.pageTask.updateMany({ where: { assigneeId: userId }, data: { assigneeId: null, seenAt: null } });
  await tx.pageTask.updateMany({ where: { notifiedAssigneeId: userId }, data: { notifiedAssigneeId: null } });
  await tx.pageReference.deleteMany({ where: { kind: "MENTION", targetUserId: userId } });
}

const rewrite = (userId: string, label: string) => (fragment: Y.XmlFragment) =>
  mapInlineNodes(fragment, "mention", (attrs) => (attrs.id === userId ? { id: null, label } : undefined));

// The snapshot becomes the whole state and the log before it goes, so the
// earlier wording of the mention is no longer stored. Open copies pull a
// reset, as after any compaction.
async function foldLog(pageId: string): Promise<void> {
  await prisma.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT "id" FROM "Page" WHERE "id" = ${pageId} FOR UPDATE`;
    const loaded = await loadDoc(tx, pageId);
    if (loaded.seq === loaded.docSeq) return;
    await tx.page.update({ where: { id: pageId }, data: { docState: Y.encodeStateAsUpdate(loaded.doc) as Uint8Array<ArrayBuffer>, docSeq: loaded.seq } });
    await tx.pageUpdate.deleteMany({ where: { pageId, seq: { lte: loaded.seq } } });
  }, { timeout: 15_000 });
}

async function rewriteVersions(pageId: string, userId: string, label: string): Promise<void> {
  const versions = await prisma.pageVersion.findMany({ where: { pageId }, select: { id: true, state: true } });
  for (const version of versions) {
    const doc = new Y.Doc();
    Y.applyUpdate(doc, decompressState(version.state));
    let changed = 0;
    doc.transact(() => { changed = rewrite(userId, label)(pageFragment(doc)); });
    if (changed) await prisma.pageVersion.update({ where: { id: version.id }, data: { state: compressState(Y.encodeStateAsUpdate(doc)) as Uint8Array<ArrayBuffer> } });
  }
}

// After the erasure transaction: each page that named them reads "Former
// member" instead (a system edit), and is derived so its text, search,
// projections and open screens follow (page.content, scoped by access).
export async function rewriteMentionsOfMember(userId: string, label: string, pageIds: readonly string[]): Promise<number> {
  let rewritten = 0;
  for (const pageId of pageIds) {
    try {
      const exists = await prisma.page.findUnique({ where: { id: pageId }, select: { id: true } });
      if (!exists) continue;
      const edited = await editPageDoc(pageId, null, rewrite(userId, label));
      await rewriteVersions(pageId, userId, label);
      if (!edited) continue;
      rewritten += 1;
      await foldLog(pageId);
      await derivePage(pageId, { force: true });
    } catch (error) {
      captureError(error, { area: "account", step: "erase-page-mentions", pageId });
    }
  }
  return rewritten;
}
