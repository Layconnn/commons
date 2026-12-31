import * as Y from "yjs";

import type {
  ListPageVersionsInput,
  NamePageVersionInput,
  PageVersionRefInput,
  VersionContent,
  VersionDiff,
  VersionItem,
} from "@repo/validators/page-history";
import type { Prisma } from "../../app/generated/prisma/client";

import { diffBlocks } from "../../lib/pages/diff";
import { docToJson, type PageJson } from "../../lib/pages/schema";
import { prisma } from "../db/prisma";
import { AppError } from "../errors/app-error";
import { scheduleDerive } from "../pages/derive";
import { replaceContent } from "../pages/doc-edit";
import { editPageDoc, loadDoc } from "../pages/doc-store";
import { emitPage, type PageAudience } from "../pages/page-live";
import { requirePage, type AccessiblePage } from "../pages/page.access";
import { decompressState, keepVersion } from "../pages/versions";
import { memberLabel, recordActivity } from "./activity.service";

// Page history (knowledge TDD, History; FRD F10, FR-39 to FR-43). Versions are
// gzipped Yjs states (server/pages/versions.ts): derive and the sweep keep the
// automatic ones, this service lists them, opens one as JSON, compares it with
// the current page by block id, names the current state, and restores. A
// restore is a server edit through the document store, so it is stored,
// checked and relayed to every open copy like any change (FR-42, NFR-13);
// the current state is kept as "Before restore" first, and the result as a
// version by the restorer. Every read needs read access, naming and restoring
// need edit access (FRD Permissions). Notices go through emitPage, so a
// private page's history is only ever announced to its creator (NFR-2).

type Tx = Prisma.TransactionClient;

export const VERSION_NOT_FOUND = "Version not found.";

const itemSelect = {
  id: true, kind: true, name: true, title: true, createdAt: true, createdByLabel: true, editorLabels: true,
} as const;

type VersionRow = { id: string; kind: VersionItem["kind"]; name: string | null; title: string; createdAt: Date; createdByLabel: string; editorLabels: string[] };

const toItem = (row: VersionRow): VersionItem => ({
  id: row.id,
  kind: row.kind,
  name: row.name,
  title: row.title,
  createdAt: row.createdAt,
  createdByLabel: row.createdByLabel,
  editors: row.editorLabels,
});

// Who hears about the page: a row answers to its database (page-live.ts).
async function audienceOf(db: Tx | typeof prisma, page: AccessiblePage): Promise<PageAudience> {
  if (!page.databaseId) return { id: page.id, workspaceId: page.workspaceId, access: page.access, createdById: page.createdById };
  const database = await db.page.findUnique({ where: { id: page.databaseId }, select: { createdById: true } });
  return { id: page.id, workspaceId: page.workspaceId, access: page.access, createdById: database?.createdById ?? page.createdById };
}

async function findVersion(pageId: string, versionId: string) {
  const version = await prisma.pageVersion.findFirst({ where: { id: versionId, pageId }, select: { ...itemSelect, state: true } });
  if (!version) throw new AppError("NOT_FOUND", VERSION_NOT_FOUND);
  return version;
}

function versionJson(state: Uint8Array): PageJson {
  const doc = new Y.Doc();
  try {
    Y.applyUpdate(doc, decompressState(state));
    return docToJson(doc);
  } finally {
    doc.destroy();
  }
}

// Keeps the page's current state as a version, under the page's derive lock
// so an automatic version from derive cannot be kept at the same moment with
// the same authors.
async function keepCurrent(tx: Tx, pageId: string, input: { kind: "NAMED" | "BEFORE_RESTORE" | "RESTORE"; name?: string | null; createdBy: { id: string; label: string } }) {
  await tx.$queryRaw`SELECT pg_advisory_xact_lock(hashtext(${pageId}))::text`;
  const page = await tx.page.findUniqueOrThrow({ where: { id: pageId }, select: { workspaceId: true, title: true, pendingEditorIds: true } });
  const loaded = await loadDoc(tx, pageId);
  try {
    const version = await keepVersion(tx, {
      pageId, workspaceId: page.workspaceId, kind: input.kind, name: input.name ?? null, title: page.title, seq: loaded.seq,
      doc: loaded.doc, editorIds: page.pendingEditorIds, createdBy: input.createdBy,
    });
    return { id: version.id, title: page.title };
  } finally {
    loaded.doc.destroy();
  }
}

export const pageHistoryService = {
  // Newest first (F10): time, authors, and the name of named versions.
  async list(userId: string, input: ListPageVersionsInput): Promise<{ items: VersionItem[]; nextCursor: string | null }> {
    const page = await requirePage(prisma, userId, input.pageId, "read");
    if (input.cursor) {
      const cursor = await prisma.pageVersion.findFirst({ where: { id: input.cursor, pageId: page.id }, select: { id: true } });
      if (!cursor) throw new AppError("BAD_REQUEST", "This list moved on. Reload the history.");
    }
    const rows = await prisma.pageVersion.findMany({
      where: { pageId: page.id },
      orderBy: [{ createdAt: "desc" }, { id: "desc" }],
      ...(input.cursor ? { cursor: { id: input.cursor }, skip: 1 } : {}),
      take: input.take + 1,
      select: itemSelect,
    });
    const items = rows.slice(0, input.take).map(toItem);
    return { items, nextCursor: rows.length > input.take ? items.at(-1)!.id : null };
  },

  // A version's content, rendered read-only (FR-41).
  async get(userId: string, input: PageVersionRefInput): Promise<VersionContent> {
    const page = await requirePage(prisma, userId, input.pageId, "read");
    const version = await findVersion(page.id, input.versionId);
    return { ...toItem(version), content: versionJson(version.state) };
  },

  // Compare with current (FR-41): blocks Added, Removed and Changed, matched
  // by block id, from the version to the page as it is now.
  async diff(userId: string, input: PageVersionRefInput): Promise<VersionDiff> {
    const page = await requirePage(prisma, userId, input.pageId, "read");
    const version = await findVersion(page.id, input.versionId);
    const current = await loadDoc(prisma, page.id);
    try {
      const { blocks, counts } = diffBlocks(versionJson(version.state), docToJson(current.doc));
      return { versionId: version.id, blocks, counts };
    } finally {
      current.doc.destroy();
    }
  },

  // A named version of the current state (FR-40), with a PAGE_VERSION_NAMED
  // event outside private pages (FR-70).
  async name(userId: string, input: NamePageVersionInput): Promise<VersionItem> {
    const page = await requirePage(prisma, userId, input.pageId, "edit");
    const audience = await audienceOf(prisma, page);
    const kept = await prisma.$transaction(async (tx) => {
      const label = await memberLabel(tx, userId);
      const version = await keepCurrent(tx, page.id, { kind: "NAMED", name: input.name, createdBy: { id: userId, label } });
      if (audience.access !== "PRIVATE") {
        // Its notice (page.versions with g) reaches the workspace.
        await recordActivity(tx, {
          workspaceId: page.workspaceId, actorUserId: userId, actorLabel: label, kind: "PAGE_VERSION_NAMED",
          subjectType: "PAGE", subjectId: page.id, summary: { title: version.title, name: input.name },
        });
      }
      return tx.pageVersion.findUniqueOrThrow({ where: { id: version.id }, select: itemSelect });
    }, { timeout: 15_000, maxWait: 10_000 });
    if (audience.access === "PRIVATE") emitPage(audience, "page.versions", { by: userId });
    return toItem(kept);
  },

  // Restore (FR-42): "Before restore" of the current state, then the page's
  // content becomes the version's through the store (relayed to every open
  // copy; comments re-anchor by their quotes in the browser), then the result
  // is kept as a version by the restorer. The page's title is left as it is:
  // a restore brings back content.
  async restore(userId: string, input: PageVersionRefInput): Promise<{ seq: number }> {
    const page = await requirePage(prisma, userId, input.pageId, "edit");
    const version = await findVersion(page.id, input.versionId);
    const json = versionJson(version.state);
    const audience = await audienceOf(prisma, page);
    // The page already holds this content: nothing to restore or to keep.
    const current = await loadDoc(prisma, page.id);
    try {
      if (JSON.stringify(docToJson(current.doc)) === JSON.stringify(json)) return { seq: current.seq };
    } finally {
      current.doc.destroy();
    }
    const label = await memberLabel(prisma, userId);
    const createdBy = { id: userId, label };

    await prisma.$transaction((tx) => keepCurrent(tx, page.id, { kind: "BEFORE_RESTORE", createdBy }), { timeout: 15_000, maxWait: 10_000 });
    const edited = await editPageDoc(page.id, { userId }, (fragment) => replaceContent(fragment, json));
    if (edited) {
      await prisma.$transaction((tx) => keepCurrent(tx, page.id, { kind: "RESTORE", name: version.name, createdBy }), { timeout: 15_000, maxWait: 10_000 });
      // Text, search and projections follow the restored content now, not in 3 seconds.
      await scheduleDerive(page.id, null);
    }
    emitPage(audience, "page.versions", { by: userId });
    return { seq: edited?.seq ?? current.seq };
  },
};
