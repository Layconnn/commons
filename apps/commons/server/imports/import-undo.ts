import type { Prisma } from "../../app/generated/prisma/client";

import { MAX_DEPTH } from "../../lib/pages/limits";
import { pagePermissions } from "../../lib/pages/permissions";
import { plural } from "../../lib/imports/paths";
import { formatKey } from "../../lib/work/keys";
import type { FullRole } from "../enterprise/membership";
import { emitLive } from "../live/publish";
import { recomputeDelivery } from "../work/delivery";
import { lockTree } from "./import-pages";

// Undoing an import (H7 FRD, FR-55), in the caller's transaction. Pages and
// databases go to the trash as if their tops had been trashed there (H4
// FR-8), so each can be restored with what was under it; a database takes its
// rows with it. Tasks nobody touched are deleted; the others stay.

type Tx = Prisma.TransactionClient;

// Kept tasks named one by one; the rest are counted.
const NAMED_KEPT = 50;
const DELETE_BATCH = 1_000;

export type Undone = { trashed: number; deletedTasks: number; keptTasks: number; keptPages: number; kept: string[] };

async function trashPages(tx: Tx, job: { id: string; workspaceId: string }, userId: string, role: FullRole): Promise<{ trashed: number; keptPages: number }> {
  await lockTree(tx, job.workspaceId);
  // The tops: imported pages not under another imported page.
  const tops = await tx.page.findMany({
    where: { importJobId: job.id, workspaceId: job.workspaceId, archivedAt: null, databaseId: null, OR: [{ parentId: null }, { parent: { importJobId: null } }, { parent: { importJobId: { not: job.id } } }] },
    select: { id: true, access: true, createdById: true, ownerId: true, isTemplate: true },
  });
  const allowed = tops.filter((page) => pagePermissions({ access: page.access, createdById: page.createdById, ownerId: page.ownerId, isTemplate: page.isTemplate, archived: false, role, isEditor: false }, userId).canTrash);
  const ids = allowed.map((page) => page.id);
  // Everything under each top. A page under two of them (moved since) goes
  // with the one furthest up.
  const trashed = ids.length ? await tx.$executeRaw`
    WITH RECURSIVE down AS (
      SELECT "id", "id" AS root, 0 AS level FROM "Page" WHERE "id" = ANY(${ids}::text[])
      UNION ALL
      SELECT c."id", down.root, down.level + 1 FROM "Page" c JOIN down ON c."parentId" = down."id" WHERE c."archivedAt" IS NULL AND down.level < ${MAX_DEPTH * 5}
    ), picked AS (SELECT DISTINCT ON ("id") "id", root FROM down ORDER BY "id", level DESC)
    UPDATE "Page" p SET "archivedAt" = now(), "archivedById" = ${userId}, "archiveRootId" = picked.root, "updatedAt" = now()
    FROM picked WHERE p."id" = picked."id" AND p."archivedAt" IS NULL` : 0;
  return { trashed, keptPages: tops.length - allowed.length };
}

async function deleteTasks(tx: Tx, job: { id: string; workspaceId: string }, actor: { userId: string; label: string }): Promise<{ deletedTasks: number; kept: { number: number; title: string }[] }> {
  const where = { importJobId: job.id, workspaceId: job.workspaceId } as const;
  const untouched = { comments: { none: {} }, githubLinks: { none: {} }, pageTask: null, events: { none: { field: { not: "created" } } } } satisfies Prisma.TaskWhereInput;
  // Locked first, so a comment or a change made at this moment waits.
  await tx.$queryRaw`SELECT "id" FROM "Task" WHERE "importJobId" = ${job.id} ORDER BY "id" FOR UPDATE`;
  const going = await tx.task.findMany({ where: { ...where, ...untouched }, select: { id: true, decisionId: true, assigneeId: true } });
  for (let at = 0; at < going.length; at += DELETE_BATCH) await tx.task.deleteMany({ where: { id: { in: going.slice(at, at + DELETE_BATCH).map((task) => task.id) } } });
  for (const decisionId of [...new Set(going.map((task) => task.decisionId).filter((id): id is string => id !== null))].sort()) {
    await recomputeDelivery(tx, decisionId, { kind: "member", userId: actor.userId, label: actor.label });
    emitLive({ k: "task.changed", w: job.workspaceId, x: decisionId, by: actor.userId });
  }
  for (const userId of new Set(going.map((task) => task.assigneeId).filter((id): id is string => id !== null))) emitLive({ k: "tasks.mine", u: userId, by: actor.userId });
  return { deletedTasks: going.length, kept: await tx.task.findMany({ where, orderBy: { number: "asc" }, select: { number: true, title: true } }) };
}

export async function undoItems(tx: Tx, job: { id: string; workspaceId: string }, actor: { userId: string; role: FullRole; label: string }): Promise<Undone> {
  const pages = await trashPages(tx, job, actor.userId, actor.role);
  const tasks = await deleteTasks(tx, job, actor);
  const kept: string[] = [];
  if (pages.keptPages) kept.push(`${plural(pages.keptPages, "page")} stayed: you can’t move ${pages.keptPages === 1 ? "it" : "them"} to the trash.`);
  if (tasks.kept.length) {
    const workspace = await tx.workspace.findUnique({ where: { id: job.workspaceId }, select: { taskPrefix: true } });
    for (const task of tasks.kept.slice(0, NAMED_KEPT)) kept.push(`Kept ${formatKey(workspace?.taskPrefix ?? "TASK", task.number)} “${task.title}”: someone has worked on it.`);
    if (tasks.kept.length > NAMED_KEPT) kept.push(`Kept ${plural(tasks.kept.length - NAMED_KEPT, "more task")} someone has worked on.`);
  }
  return { ...pages, deletedTasks: tasks.deletedTasks, keptTasks: tasks.kept.length, kept };
}
