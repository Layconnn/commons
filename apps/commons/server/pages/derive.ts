import * as Y from "yjs";

import type { Prisma } from "../../app/generated/prisma/client";
import { extractReferences, extractTasks, extractTeamMentions, extractText } from "../../lib/pages/derive";
import { AUTO_VERSION_MS, COMPACT_BYTES, COMPACT_UPDATES, DERIVE_MIN_MS } from "../../lib/pages/limits";
import { docFromStored, docToJson } from "../../lib/pages/schema";
import { prisma, prismaTx } from "../db/prisma";
import { activeTeamHandles } from "../teams/team-mentions";
import { emitLive, withLiveChanges } from "../live/publish";
import { captureError } from "../observability/sentry";
import { notificationService } from "../services/notification.service";
import { emitPage, type PageAudience } from "./page-live";
import { keepVersion } from "./versions";
import { afterActionItemsDerived } from "../work/hooks/action-items";

// Deriving a page (knowledge TDD, "Derive"; FR-27, FR-33, FR-67, NFR-12):
// from the document to contentJson, plainText, wordCount and the PageReference
// and PageTask projections, so reads stay indexed and the document stays the
// one truth. One derive per page at a time (an advisory lock; a second caller
// skips). It also compacts the log, keeps an AUTO version after 10 minutes
// with changes, plans notifications for new mentions and newly assigned
// to-dos, and tells open screens (page.content). Runs after pushes (at most
// every DERIVE_MIN_MS), from the checkpoint beacon, and from the sweep.

export type DeriveResult = { derived: boolean; seq: number | null; compacted: boolean; versionId: string | null };

type Tx = Prisma.TransactionClient;

const SKIPPED: DeriveResult = { derived: false, seq: null, compacted: false, versionId: null };

async function audienceOf(tx: Tx, page: { id: string; workspaceId: string; access: PageAudience["access"]; createdById: string | null; databaseId: string | null }): Promise<PageAudience> {
  if (!page.databaseId) return page;
  const database = await tx.page.findUnique({ where: { id: page.databaseId }, select: { access: true, createdById: true } });
  return { id: page.id, workspaceId: page.workspaceId, access: database?.access ?? page.access, createdById: database?.createdById ?? page.createdById };
}

const dayOrNull = (day: string | null) => (day ? new Date(`${day}T00:00:00.000Z`) : null);

export async function derivePage(pageId: string, options: { force?: boolean; now?: Date } = {}): Promise<DeriveResult> {
  const now = options.now ?? new Date();
  const outcome = await prisma.$transaction(async (tx) => {
    const [lock] = await tx.$queryRaw<{ locked: boolean }[]>`SELECT pg_try_advisory_xact_lock(hashtext(${pageId})) AS "locked"`;
    if (!lock?.locked) return null;
    const page = await tx.page.findUnique({
      where: { id: pageId },
      select: {
        id: true, workspaceId: true, access: true, createdById: true, databaseId: true, title: true, createdAt: true,
        docState: true, docSeq: true, lastSeq: true, derivedSeq: true, pendingEditorIds: true, lastVersionAt: true, lastEditedById: true, contentJson: true,
      },
    });
    if (!page) return null;
    if (!options.force && page.derivedSeq >= page.lastSeq) return null;

    const updates = await tx.pageUpdate.findMany({ where: { pageId, seq: { gt: page.docSeq } }, orderBy: { seq: "asc" }, select: { seq: true, update: true } });
    const doc = docFromStored(page.docState, updates.map((row) => row.update));
    const seq = updates.at(-1)?.seq ?? page.docSeq;

    const json = docToJson(doc);
    const { text, words } = extractText(json);
    const references = extractReferences(json);
    const tasks = extractTasks(json);

    // References (FR-33): replaced by difference, so unchanged rows stay put.
    const existingRefs = await tx.pageReference.findMany({ where: { pageId }, select: { id: true, blockId: true, targetKey: true, snippet: true, kind: true, targetUserId: true } });
    const refKey = (ref: { blockId: string; targetKey: string }) => `${ref.blockId}\n${ref.targetKey}`;
    const wanted = new Map(references.map((ref) => [refKey(ref), ref]));
    const stale = existingRefs.filter((ref) => !wanted.has(refKey(ref))).map((ref) => ref.id);
    if (stale.length) await tx.pageReference.deleteMany({ where: { id: { in: stale } } });
    const kept = new Map(existingRefs.map((ref) => [refKey(ref), ref]));
    const fresh = references.filter((ref) => !kept.has(refKey(ref)));
    // A page link to a page that no longer exists (purged) is left out.
    const linkTargets = [...new Set(fresh.map((ref) => ref.targetPageId).filter((id): id is string => Boolean(id)))];
    const existingTargets = linkTargets.length ? new Set((await tx.page.findMany({ where: { id: { in: linkTargets }, workspaceId: page.workspaceId }, select: { id: true } })).map((row) => row.id)) : new Set<string>();
    const insertable = fresh.filter((ref) => !ref.targetPageId || existingTargets.has(ref.targetPageId));
    if (insertable.length) {
      await tx.pageReference.createMany({ data: insertable.map((ref) => ({ ...ref, workspaceId: page.workspaceId, pageId })), skipDuplicates: true });
    }
    for (const ref of references) {
      const old = kept.get(refKey(ref));
      if (old && old.snippet !== ref.snippet) await tx.pageReference.update({ where: { id: old.id }, data: { snippet: ref.snippet } });
    }
    const hadMention = new Set(existingRefs.filter((ref) => ref.kind === "MENTION").map((ref) => refKey(ref)));
    const newMentions = insertable.filter((ref) => ref.kind === "MENTION" && !hadMention.has(refKey(ref)) && ref.targetUserId)
      .map((ref) => ({ blockId: ref.blockId, userId: ref.targetUserId! }));

    // Team handles written since the last derive, one per block (H7 FR-10).
    const hadTeams = new Set(page.contentJson ? extractTeamMentions(page.contentJson as ReturnType<typeof docToJson>).map((item) => `${item.blockId}\n${item.handle}`) : []);
    const newTeamMentions = extractTeamMentions(json).filter((item) => !hadTeams.has(`${item.blockId}\n${item.handle}`));

    // To-dos (FR-67): upserted and removed by block id.
    const existingTasks = await tx.pageTask.findMany({ where: { pageId }, select: { id: true, blockId: true, assigneeId: true, checked: true, notifiedAssigneeId: true, text: true, dueOn: true, decisionId: true } });
    const taskByBlock = new Map(existingTasks.map((task) => [task.blockId, task]));
    const goneTasks = existingTasks.filter((task) => !tasks.some((next) => next.blockId === task.blockId));
    if (goneTasks.length) await tx.pageTask.deleteMany({ where: { id: { in: goneTasks.map((task) => task.id) } } });
    const assigned: { taskId: string; assigneeId: string }[] = [];
    // Owners whose own lists change (H4 row 11, FR-69): a to-do of theirs was
    // ticked, edited, removed, or moved to or from them.
    const touchedOwners = new Set<string>(goneTasks.flatMap((task) => (task.assigneeId ? [task.assigneeId] : [])));
    // Ticks that changed on existing to-dos, for converted tasks (H5 FR-27).
    const ticks: { pageTaskId: string; pageId: string; blockId: string; checked: boolean }[] = [];
    for (const task of tasks) {
      const old = taskByBlock.get(task.blockId);
      if (old && old.checked !== task.checked) ticks.push({ pageTaskId: old.id, pageId, blockId: task.blockId, checked: task.checked });
      const changed = !old || old.assigneeId !== task.assigneeId || old.checked !== task.checked || old.text !== task.text
        || old.decisionId !== task.decisionId || (old.dueOn?.toISOString().slice(0, 10) ?? null) !== task.dueOn;
      if (changed) {
        if (task.assigneeId) touchedOwners.add(task.assigneeId);
        if (old?.assigneeId) touchedOwners.add(old.assigneeId);
      }
      const data = {
        text: task.text,
        assigneeId: task.assigneeId,
        dueOn: dayOrNull(task.dueOn),
        checked: task.checked,
        checkedAt: task.checked ? (old?.checked ? undefined : now) : null,
        decisionId: task.decisionId,
        // A new owner has not seen it yet.
        ...(old && old.assigneeId !== task.assigneeId ? { seenAt: null } : {}),
      };
      const saved = old
        ? await tx.pageTask.update({ where: { id: old.id }, data, select: { id: true, notifiedAssigneeId: true } })
        : await tx.pageTask.create({ data: { ...data, checkedAt: task.checked ? now : null, workspaceId: page.workspaceId, pageId, blockId: task.blockId }, select: { id: true, notifiedAssigneeId: true } });
      if (task.assigneeId && !task.checked && saved.notifiedAssigneeId !== task.assigneeId) {
        assigned.push({ taskId: saved.id, assigneeId: task.assigneeId });
        await tx.pageTask.update({ where: { id: saved.id }, data: { notifiedAssigneeId: task.assigneeId } });
      }
    }
    // H5 slots (derive hooks): the work row fills its hook's body.
    if (ticks.length) await afterActionItemsDerived(tx, ticks);
    // /H5 slots

    // Compaction (NFR-12): fold the log into the snapshot. The row lock keeps
    // pushes out while the snapshot and the log change together.
    let compacted = false;
    const bytes = updates.reduce((sum, row) => sum + row.update.byteLength, 0);
    if (updates.length >= COMPACT_UPDATES || bytes >= COMPACT_BYTES) {
      await tx.$queryRaw`SELECT "id" FROM "Page" WHERE "id" = ${pageId} FOR UPDATE`;
      await tx.page.update({ where: { id: pageId }, data: { docState: Y.encodeStateAsUpdate(doc) as Uint8Array<ArrayBuffer>, docSeq: seq } });
      await tx.pageUpdate.deleteMany({ where: { pageId, seq: { lte: seq } } });
      compacted = true;
    }

    await tx.page.update({
      where: { id: pageId },
      data: { contentJson: json as Prisma.InputJsonValue, plainText: text, wordCount: words, derivedSeq: Math.max(page.derivedSeq, seq), derivedAt: now },
    });

    // An automatic version after 10 minutes with changes (FR-39).
    let versionId: string | null = null;
    const since = page.lastVersionAt ?? page.createdAt;
    if (page.pendingEditorIds.length && now.getTime() - since.getTime() >= AUTO_VERSION_MS) {
      versionId = (await keepVersion(tx, { pageId, workspaceId: page.workspaceId, kind: "AUTO", title: page.title, seq, doc, editorIds: page.pendingEditorIds, createdBy: null })).id;
    }

    return {
      result: { derived: true, seq, compacted, versionId } satisfies DeriveResult,
      audience: await audienceOf(tx, page),
      actorUserId: page.lastEditedById ?? page.createdById,
      newMentions,
      newTeamMentions,
      assigned,
      touchedOwners: [...touchedOwners],
    };
  }, { timeout: 30_000, maxWait: 10_000 });
  if (!outcome) return SKIPPED;

  const { audience } = outcome;
  // Meta, backlinks, embeds and follow-ups refetch; the open editor already
  // has the change from the page channel.
  emitPage(audience, "page.content");
  if (outcome.result.versionId) emitPage(audience, "page.versions");
  if (outcome.actorUserId) {
    const handles = new Set(await activeTeamHandles(prismaTx, audience.workspaceId, [...new Set(outcome.newTeamMentions.map((item) => item.handle))]));
    const teamMentions = outcome.newTeamMentions.filter((item) => handles.has(item.handle));
    if (outcome.newMentions.length || teamMentions.length) {
      await notificationService.enqueuePageEvent({ kind: "page_mentions", actorUserId: outcome.actorUserId, workspaceId: audience.workspaceId, pageId, mentions: outcome.newMentions, teamMentions });
    }
    if (outcome.assigned.length) {
      await notificationService.enqueuePageEvent({ kind: "page_tasks_assigned", actorUserId: outcome.actorUserId, workspaceId: audience.workspaceId, pageId, tasks: outcome.assigned });
    }
  }
  // Each owner's own lists (My action items, Needs you) refresh: a personal
  // notice, and for a private page only its creator ever hears (NFR-2).
  for (const userId of new Set([...outcome.assigned.map((task) => task.assigneeId), ...outcome.touchedOwners])) {
    if (audience.access === "PRIVATE" && userId !== audience.createdById) continue;
    emitLive({ k: "page.tasks", w: audience.workspaceId, g: pageId, u: userId, s: "p" });
  }
  return outcome.result;
}

// After a push: derive later in the same function (Next's after()), at most
// every DERIVE_MIN_MS per page. Tests swap the scheduler to run it inline.
type DeriveScheduler = (pageId: string, run: () => Promise<unknown>) => void;

let scheduler: DeriveScheduler | null = null;

export function setDeriveSchedulerForTests(next: DeriveScheduler | null) {
  scheduler = next;
}

export async function scheduleDerive(pageId: string, derivedAt: Date | null, now = new Date()): Promise<void> {
  if (derivedAt && now.getTime() - derivedAt.getTime() < DERIVE_MIN_MS) return;
  // Its own collector: after() keeps the request's async context, whose
  // collector was already published when the response went out, so notices
  // pushed there (page.content) would never be sent.
  const run = () => withLiveChanges(() => derivePage(pageId)).catch((error) => captureError(error, { area: "page-derive", pageId }));
  if (scheduler) {
    scheduler(pageId, run);
    return;
  }
  try {
    // Loaded on use, so scripts and node tests never pull in Next.
    const { after } = await import("next/server");
    after(run);
  } catch {
    // Outside a request (scripts, tests): run now in the background.
    void run();
  }
}
