import { gunzipSync, gzipSync } from "node:zlib";

import * as Y from "yjs";

import type { PageVersionKind, Prisma } from "../../app/generated/prisma/client";
import { activityActorLabel } from "../services/activity.service";

// Keeping a version of a page (knowledge TDD, History; FR-39 to FR-43): the
// whole Yjs state, gzipped, with the authors since the previous version.
// The derive step keeps AUTO versions after 10 minutes with changes, the
// sweep and the checkpoint keep session-end ones; row 7 adds named versions,
// restores and thinning on top of keepVersion.

export const compressState = (state: Uint8Array) => new Uint8Array(gzipSync(state));
export const decompressState = (stored: Uint8Array) => new Uint8Array(gunzipSync(stored));

export type KeepVersionInput = {
  pageId: string;
  workspaceId: string;
  kind: PageVersionKind;
  name?: string | null;
  title: string;
  seq: number;
  doc: Y.Doc;
  // Authors since the previous version (Page.pendingEditorIds).
  editorIds: readonly string[];
  createdBy: { id: string; label: string } | null;
};

// Writes the version and clears the authors it records from the page's
// pending list (others may have been added meanwhile). Call it inside the
// transaction that read the document.
export async function keepVersion(tx: Prisma.TransactionClient, input: KeepVersionInput): Promise<{ id: string }> {
  const editors = input.editorIds.length
    ? await tx.user.findMany({ where: { id: { in: [...input.editorIds] } }, select: { id: true, name: true, username: true } })
    : [];
  const labelOf = new Map(editors.map((user) => [user.id, activityActorLabel(user)]));
  const version = await tx.pageVersion.create({
    data: {
      workspaceId: input.workspaceId,
      pageId: input.pageId,
      kind: input.kind,
      name: input.name ?? null,
      seq: input.seq,
      title: input.title,
      state: compressState(Y.encodeStateAsUpdate(input.doc)) as Uint8Array<ArrayBuffer>,
      editorIds: [...input.editorIds],
      editorLabels: input.editorIds.map((id) => labelOf.get(id) ?? "Former member"),
      createdById: input.createdBy?.id ?? null,
      createdByLabel: input.createdBy?.label ?? "Commons",
    },
    select: { id: true },
  });
  await tx.$executeRaw`
    UPDATE "Page" SET
      "lastVersionAt" = now(),
      "pendingEditorIds" = ARRAY(SELECT unnest("pendingEditorIds") EXCEPT SELECT unnest(${[...input.editorIds]}::text[]))
    WHERE "id" = ${input.pageId}`;
  return version;
}
