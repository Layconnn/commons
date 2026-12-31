import { randomUUID } from "node:crypto";

import * as Y from "yjs";

import { Prisma } from "../../app/generated/prisma/client";
import { extractText } from "../../lib/pages/derive";
import { ERROR_COPY } from "../../lib/pages/labels";
import { MAX_STATE, MAX_TEXT, MAX_UPDATE } from "../../lib/pages/limits";
import { applyStoredUpdates, docFromStored, docToJson, pageFragment, PageContentError, parsePageJson } from "../../lib/pages/schema";
import { prisma } from "../db/prisma";
import { AppError } from "../errors/app-error";
import { activityActorLabel } from "../services/activity.service";
import { relayUpdate } from "./relay";

// The page document store (knowledge TDD, "Document store"; FR-20, FR-21,
// FR-56, NFR-12, NFR-13). A page's content is a Yjs document kept as a
// compacted snapshot (Page.docState, up to docSeq) and an append-only log of
// updates after it (PageUpdate). The server is the only writer: every change,
// from a browser or from the server itself, goes through appendChange, which
// holds the page row, decodes and checks the result against the schema and
// the size limits, stores it with the next seq, and relays it after commit.
// Vercel Functions keep nothing between requests, so each call loads the
// document from Postgres.

type Db = Prisma.TransactionClient | typeof prisma;

export const PAGE_CHANGED_RELOAD = "This page changed in a way this tab can't follow. Reload to continue.";

export type LoadedDoc = {
  doc: Y.Doc;
  // The last seq folded into the document.
  seq: number;
  docSeq: number;
  // Updates after docSeq (compaction thresholds).
  pendingUpdates: number;
  pendingBytes: number;
};

async function readLog(db: Db, pageId: string) {
  const page = await db.page.findUnique({ where: { id: pageId }, select: { docState: true, docSeq: true, lastSeq: true } });
  if (!page) return null;
  const updates = await db.pageUpdate.findMany({ where: { pageId, seq: { gt: page.docSeq } }, orderBy: { seq: "asc" }, select: { seq: true, update: true } });
  return { page, updates };
}

// No Yjs formatting cleanup on the server's copy: see applyStoredUpdates.
function buildDoc(state: Uint8Array | null, updates: { update: Uint8Array }[]): Y.Doc {
  return docFromStored(state, updates.map((row) => row.update));
}

// docState plus the updates after it, in order (pass a transaction to read
// both in one snapshot).
export async function loadDoc(db: Db, pageId: string): Promise<LoadedDoc> {
  const log = await readLog(db, pageId);
  if (!log) throw new AppError("NOT_FOUND", "Page not found.");
  const last = log.updates.at(-1)?.seq ?? log.page.docSeq;
  return {
    doc: buildDoc(log.page.docState, log.updates),
    seq: last,
    docSeq: log.page.docSeq,
    pendingUpdates: log.updates.length,
    pendingBytes: log.updates.reduce((sum, row) => sum + row.update.byteLength, 0),
  };
}

// The page's whole state as one update, and the seq it reflects, read in one
// snapshot so a compaction between the two reads cannot split them.
export async function readState(pageId: string): Promise<{ state: Uint8Array; seq: number }> {
  return prisma.$transaction(async (tx) => {
    const log = await readLog(tx, pageId);
    if (!log) throw new AppError("NOT_FOUND", "Page not found.");
    const parts = [...(log.page.docState?.length ? [log.page.docState] : []), ...log.updates.map((row) => row.update)];
    const state = parts.length ? Y.mergeUpdates(parts) : Y.encodeStateAsUpdate(new Y.Doc());
    return { state, seq: log.updates.at(-1)?.seq ?? log.page.docSeq };
  }, { isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead });
}

export type PullResult =
  | { kind: "updates"; seq: number; updates: { seq: number; update: Uint8Array }[] }
  | { kind: "reset"; seq: number; state: Uint8Array };

// Updates after "after", or the whole state when the log was compacted past it.
export async function pullUpdates(pageId: string, after: number): Promise<PullResult> {
  return prisma.$transaction(async (tx) => {
    const page = await tx.page.findUnique({ where: { id: pageId }, select: { docState: true, docSeq: true, lastSeq: true } });
    if (!page) throw new AppError("NOT_FOUND", "Page not found.");
    if (after < page.docSeq) {
      const updates = await tx.pageUpdate.findMany({ where: { pageId, seq: { gt: page.docSeq } }, orderBy: { seq: "asc" }, select: { seq: true, update: true } });
      const parts = [...(page.docState?.length ? [page.docState] : []), ...updates.map((row) => row.update)];
      return { kind: "reset" as const, seq: updates.at(-1)?.seq ?? page.docSeq, state: parts.length ? Y.mergeUpdates(parts) : Y.encodeStateAsUpdate(new Y.Doc()) };
    }
    const updates = await tx.pageUpdate.findMany({ where: { pageId, seq: { gt: after } }, orderBy: { seq: "asc" }, select: { seq: true, update: true } });
    return { kind: "updates" as const, seq: updates.at(-1)?.seq ?? Math.max(after, page.lastSeq), updates };
  }, { isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead });
}

// The checks every stored change passes (FR-21, FR-56): the document decodes,
// fits the schema and the link and image rules, and stays within the limits.
export function checkDocument(doc: Y.Doc): { text: string; stateBytes: number } {
  if (doc.store.pendingStructs || doc.store.pendingDs) throw new AppError("CONFLICT", PAGE_CHANGED_RELOAD);
  const json = docToJson(doc);
  try {
    parsePageJson(json);
  } catch (error) {
    if (error instanceof PageContentError) throw new AppError("BAD_REQUEST", error.problem === "schema" ? "This change doesn't fit the page." : error.message);
    throw error;
  }
  const { text } = extractText(json);
  if (text.length > MAX_TEXT) throw new AppError("BAD_REQUEST", ERROR_COPY.tooLarge);
  const stateBytes = Y.encodeStateAsUpdate(doc).byteLength;
  if (stateBytes > MAX_STATE) throw new AppError("BAD_REQUEST", ERROR_COPY.tooLarge);
  return { text, stateBytes };
}

export type AppendResult = { seq: number; duplicate: boolean; update: Uint8Array | null };

const isUniqueViolation = (error: unknown) => error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002";

async function storedSeq(pageId: string, nonce: string): Promise<number | null> {
  const row = await prisma.pageUpdate.findUnique({ where: { pageId_nonce: { pageId, nonce } }, select: { seq: true } });
  return row?.seq ?? null;
}

// The one write path. produce() gets the current document under the page's
// row lock and returns the update to store (null: nothing to do). A repeated
// nonce returns the stored seq without producing anything.
async function appendChange(
  input: { pageId: string; userId: string | null; nonce: string; relay?: boolean },
  produce: (doc: Y.Doc) => Uint8Array | null,
): Promise<AppendResult> {
  const repeated = await storedSeq(input.pageId, input.nonce);
  if (repeated !== null) return { seq: repeated, duplicate: true, update: null };
  let result: AppendResult;
  try {
    result = await prisma.$transaction(async (tx) => {
      // The row lock orders seqs and keeps compaction out while we read.
      const locked = await tx.$queryRaw<{ id: string }[]>`SELECT "id" FROM "Page" WHERE "id" = ${input.pageId} FOR UPDATE`;
      if (!locked.length) throw new AppError("NOT_FOUND", "Page not found.");
      const loaded = await loadDoc(tx, input.pageId);
      const update = produce(loaded.doc);
      if (!update) return { seq: loaded.seq, duplicate: false, update: null };
      checkDocument(loaded.doc);
      const label = input.userId ? await tx.user.findUnique({ where: { id: input.userId }, select: { name: true, username: true } }) : null;
      const userId = input.userId;
      const rows = await tx.$queryRaw<{ lastSeq: number }[]>`
        UPDATE "Page" SET
          "lastSeq" = "lastSeq" + 1,
          "lastEditedAt" = now(),
          "lastEditedById" = COALESCE(${userId}::text, "lastEditedById"),
          "lastEditedLabel" = COALESCE(${label ? activityActorLabel(label) : null}::text, "lastEditedLabel"),
          "pendingEditorIds" = CASE WHEN ${userId}::text IS NULL OR ${userId}::text = ANY("pendingEditorIds") THEN "pendingEditorIds" ELSE array_append("pendingEditorIds", ${userId}::text) END,
          "editorsSinceVerified" = CASE
            WHEN "verifiedAt" IS NULL OR ${userId}::text IS NULL OR ${userId}::text = "verifiedById" OR ${userId}::text = ANY("editorsSinceVerified") THEN "editorsSinceVerified"
            ELSE array_append("editorsSinceVerified", ${userId}::text) END,
          "updatedAt" = now()
        WHERE "id" = ${input.pageId}
        RETURNING "lastSeq"`;
      const seq = rows[0]!.lastSeq;
      await tx.pageUpdate.create({ data: { pageId: input.pageId, seq, update: update as Uint8Array<ArrayBuffer>, userId, nonce: input.nonce } });
      return { seq, duplicate: false, update };
    }, { timeout: 15_000 });
  } catch (error) {
    // The same batch arrived twice at once: the first one stored it.
    if (isUniqueViolation(error)) {
      const seq = await storedSeq(input.pageId, input.nonce);
      if (seq !== null) return { seq, duplicate: true, update: null };
    }
    throw error;
  }
  if (result.update && input.relay !== false) await relayUpdate(input.pageId, { seq: result.seq, update: result.update, by: input.userId });
  return result;
}

// A browser's update (pageDoc.push). The caller has checked edit access.
export async function appendUpdate(input: { pageId: string; userId: string | null; update: Uint8Array; nonce: string; relay?: boolean }): Promise<AppendResult> {
  if (!input.update.byteLength) throw new AppError("BAD_REQUEST", "This change is empty.");
  if (input.update.byteLength > MAX_UPDATE) throw new AppError("BAD_REQUEST", ERROR_COPY.tooLarge);
  return appendChange(input, (doc) => {
    try {
      applyStoredUpdates(doc, [input.update]);
    } catch {
      throw new AppError("BAD_REQUEST", "This change could not be read.");
    }
    return input.update;
  });
}

export type ServerActor = { userId: string } | null;

// A server edit (an embed after a proposal, a ticked action item, a restore,
// erasure): the edit runs on the current document in one Yjs transaction, and
// its difference is stored and relayed like a browser's update, with the
// acting member (or null for the system). Returns null when nothing changed.
export async function editPageDoc(pageId: string, actor: ServerActor, edit: (fragment: Y.XmlFragment, doc: Y.Doc) => void): Promise<{ seq: number } | null> {
  const result = await appendChange({ pageId, userId: actor?.userId ?? null, nonce: `srv:${randomUUID()}` }, (doc) => {
    // Yjs reports an update only for a transaction that changed something.
    let update: Uint8Array | null = null;
    const capture = (change: Uint8Array) => { update = change; };
    doc.on("update", capture);
    try {
      doc.transact(() => edit(pageFragment(doc), doc));
    } finally {
      doc.off("update", capture);
    }
    return update;
  });
  return result.update ? { seq: result.seq } : null;
}

// The initial state of a page made with content (a template, FR-24).
export { stateFromJson as createDocFromJson } from "../../lib/pages/schema/yxml";
