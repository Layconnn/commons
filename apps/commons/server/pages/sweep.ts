import * as Y from "yjs";

import { SESSION_IDLE_MS, SWEEP_DERIVE_AFTER_MS } from "../../lib/pages/limits";
import { prisma } from "../db/prisma";
import { captureError } from "../observability/sentry";
import { derivePage } from "./derive";
import { emitPage } from "./page-live";
import { purgeTrash } from "./sweep-steps/purge-trash";
import { thinVersions } from "./sweep-steps/thin-versions";
import type { SweepStep } from "./sweep-steps/types";
import { verificationsDue } from "./sweep-steps/verifications-due";
import { keepVersion } from "./versions";

// The knowledge sweep (knowledge TDD, Background work; NFR-12, NFR-13), every
// 10 minutes from .github/workflows/knowledge-sweep.yml through
// /api/pages/sweep. It derives pages a push left underived, keeps the version
// that ends an editing session, then runs each row's step. Work stops at the
// deadline; done: false asks the workflow to call again.

const BATCH = 20;

// A session-end version (FR-39): the page has authors not yet in a version
// and nobody has changed it for SESSION_IDLE_MS (or the tab closed).
export async function keepSessionVersion(pageId: string, now = new Date(), options: { idle?: boolean } = { idle: true }): Promise<string | null> {
  const kept = await prisma.$transaction(async (tx) => {
    const [lock] = await tx.$queryRaw<{ locked: boolean }[]>`SELECT pg_try_advisory_xact_lock(hashtext(${pageId})) AS "locked"`;
    if (!lock?.locked) return null;
    const page = await tx.page.findUnique({
      where: { id: pageId },
      select: { id: true, workspaceId: true, access: true, createdById: true, databaseId: true, title: true, docState: true, docSeq: true, pendingEditorIds: true, lastEditedAt: true, lastVersionAt: true },
    });
    if (!page || !page.pendingEditorIds.length || !page.lastEditedAt) return null;
    if (page.lastVersionAt && page.lastEditedAt <= page.lastVersionAt) return null;
    if (options.idle && now.getTime() - page.lastEditedAt.getTime() < SESSION_IDLE_MS) return null;
    const updates = await tx.pageUpdate.findMany({ where: { pageId, seq: { gt: page.docSeq } }, orderBy: { seq: "asc" }, select: { seq: true, update: true } });
    const doc = new Y.Doc();
    if (page.docState?.length) Y.applyUpdate(doc, page.docState);
    for (const row of updates) Y.applyUpdate(doc, row.update);
    const version = await keepVersion(tx, {
      pageId, workspaceId: page.workspaceId, kind: "AUTO", title: page.title, seq: updates.at(-1)?.seq ?? page.docSeq,
      doc, editorIds: page.pendingEditorIds, createdBy: null,
    });
    const database = page.databaseId ? await tx.page.findUnique({ where: { id: page.databaseId }, select: { access: true, createdById: true } }) : null;
    return { id: version.id, audience: { id: page.id, workspaceId: page.workspaceId, access: database?.access ?? page.access, createdById: database?.createdById ?? page.createdById } };
  });
  if (!kept) return null;
  emitPage(kept.audience, "page.versions");
  return kept.id;
}

// H4 slots (sweep steps): knowledge rows fill their own step's body; the list is complete.
const STEPS: { name: string; run: SweepStep }[] = [
  { name: "purgeTrash", run: purgeTrash },
  { name: "thinVersions", run: thinVersions },
  { name: "verificationsDue", run: verificationsDue },
];
// /H4 slots

export type SweepReport = { done: boolean; derived: number; versions: number; steps: Record<string, number> };

export async function runKnowledgeSweep(now: Date, deadline: number): Promise<SweepReport> {
  const report: SweepReport = { done: true, derived: 0, versions: 0, steps: {} };
  const outOfTime = () => Date.now() >= deadline;

  // Derive catch-up: pushes whose after() derive never ran or was skipped.
  const quietSince = new Date(now.getTime() - SWEEP_DERIVE_AFTER_MS);
  for (;;) {
    if (outOfTime()) return { ...report, done: false };
    const pending = await prisma.$queryRaw<{ id: string }[]>`
      SELECT "id" FROM "Page" WHERE "derivedSeq" < "lastSeq" AND "lastEditedAt" < ${quietSince}
      ORDER BY "lastEditedAt" ASC LIMIT ${BATCH}`;
    if (!pending.length) break;
    let progressed = 0;
    for (const { id } of pending) {
      if (outOfTime()) return { ...report, done: false };
      try {
        const result = await derivePage(id, { now });
        if (result.derived) progressed += 1;
      } catch (error) {
        captureError(error, { area: "knowledge-sweep", step: "derive", pageId: id });
      }
    }
    report.derived += progressed;
    // Another derive holds every one of them: leave them for the next run.
    if (!progressed) break;
  }

  // Session-end versions.
  const idleSince = new Date(now.getTime() - SESSION_IDLE_MS);
  const idle = await prisma.$queryRaw<{ id: string }[]>`
    SELECT "id" FROM "Page"
    WHERE cardinality("pendingEditorIds") > 0 AND "lastEditedAt" < ${idleSince}
      AND ("lastVersionAt" IS NULL OR "lastEditedAt" > "lastVersionAt")
    ORDER BY "lastEditedAt" ASC LIMIT ${BATCH * 5}`;
  for (const { id } of idle) {
    if (outOfTime()) return { ...report, done: false };
    try {
      if (await keepSessionVersion(id, now)) report.versions += 1;
    } catch (error) {
      captureError(error, { area: "knowledge-sweep", step: "version", pageId: id });
    }
  }
  if (idle.length === BATCH * 5) report.done = false;

  for (const step of STEPS) {
    if (outOfTime()) return { ...report, done: false };
    try {
      const result = await step.run(now, deadline);
      report.steps[step.name] = result.count;
      if (!result.done) report.done = false;
    } catch (error) {
      captureError(error, { area: "knowledge-sweep", step: step.name });
      report.done = false;
    }
  }
  return report;
}
