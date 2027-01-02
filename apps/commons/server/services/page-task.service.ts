import type { z } from "zod";

import type { ActionItem, decisionFollowUpsInputSchema, MyActionItemsInput, setActionItemDoneInputSchema } from "@repo/validators/meeting";

import type { Prisma } from "../../app/generated/prisma/client";
import { prisma } from "../db/prisma";
import { AppError } from "../errors/app-error";
import { emitLive } from "../live/publish";
import { derivePage } from "../pages/derive";
import { findBlock, setBlockAttrs } from "../pages/doc-edit";
import { editPageDoc } from "../pages/doc-store";
import { PAGE_IN_TRASH, readablePageWhere, requirePage } from "../pages/page.access";
import { formatKey } from "../../lib/work/keys";
import { activityActorLabel } from "./activity.service";
import { fullMemberWhere } from "../enterprise/membership";

// Action items (knowledge FRD, F14; FR-67 to FR-69). A to-do in a page is an
// action item; derive keeps the PageTask projection (owner = first mention,
// due = first date chip, done, "Follow-up for"). This service reads it for
// My action items, a decision's Follow-ups and the meeting panel, and ticks
// a to-do from outside the editor: a server edit through the document store,
// so the tick reaches every open copy of the page like any change (FR-69,
// NFR-13). Every read filters pages through readablePageWhere (NFR-2, NFR-7);
// ticking needs to be the item's owner or an editor of the page (FRD
// Permissions). Owners' lists refresh through personal page.tasks notices.

type Db = Prisma.TransactionClient;

export const TASK_NOT_FOUND = "Action item not found.";
export const TASK_GONE = "This action item is no longer in the page.";
const TICK_REFUSED = "Only the action item's owner and the page's editors can tick it.";
const LIST_LIMIT = 200;

export const taskSelect = {
  id: true, workspaceId: true, pageId: true, blockId: true, text: true, assigneeId: true, dueOn: true,
  checked: true, checkedAt: true, decisionId: true, createdAt: true,
  page: { select: { title: true, access: true } },
  // Work (H5 FR-26): the task it was converted to.
  task: { select: { id: true, number: true, workspace: { select: { taskPrefix: true } } } },
} as const;

export type TaskRow = Prisma.PageTaskGetPayload<{ select: typeof taskSelect }>;

// Owners, decisions and tick rights for a set of rows, then the ActionItems.
// canEdit: the pages whose content the viewer may edit (they tick any item there).
export async function toActionItems(db: Db, userId: string, rows: TaskRow[], canEdit: ReadonlySet<string>): Promise<ActionItem[]> {
  if (!rows.length) return [];
  const ownerIds = [...new Set(rows.flatMap((row) => (row.assigneeId ? [row.assigneeId] : [])))];
  const decisionIds = [...new Set(rows.flatMap((row) => (row.decisionId ? [row.decisionId] : [])))];
  const [users, members, decisions] = await Promise.all([
    ownerIds.length ? db.user.findMany({ where: { id: { in: ownerIds } }, select: { id: true, name: true, username: true } }) : [],
    ownerIds.length ? db.workspaceMember.findMany({ where: { ...fullMemberWhere(), userId: { in: ownerIds }, workspaceId: { in: [...new Set(rows.map((row) => row.workspaceId))] } }, select: { userId: true, workspaceId: true } }) : [],
    decisionIds.length ? db.decision.findMany({ where: { id: { in: decisionIds }, deletedAt: null }, select: { id: true, workspaceId: true, question: true, status: true } }) : [],
  ]);
  const userById = new Map(users.map((user) => [user.id, user]));
  const memberships = new Set(members.map((member) => `${member.workspaceId}:${member.userId}`));
  const decisionById = new Map(decisions.map((decision) => [decision.id, decision]));
  return rows.map((row) => {
    const user = row.assigneeId ? userById.get(row.assigneeId) : undefined;
    const decision = row.decisionId ? decisionById.get(row.decisionId) : undefined;
    return {
      id: row.id,
      pageId: row.pageId,
      pageTitle: row.page.title,
      workspaceId: row.workspaceId,
      blockId: row.blockId,
      text: row.text,
      // A mention of someone who is no longer a member reads "Former owner" (FR-73).
      assignee: row.assigneeId
        ? { id: row.assigneeId, label: user ? activityActorLabel(user) : "Former member", member: memberships.has(`${row.workspaceId}:${row.assigneeId}`) }
        : null,
      dueOn: row.dueOn,
      checked: row.checked,
      checkedAt: row.checkedAt,
      // Only a decision of the same workspace that still exists is shown.
      decision: decision && decision.workspaceId === row.workspaceId ? { id: decision.id, question: decision.question, status: decision.status } : null,
      can: { tick: row.assigneeId === userId || canEdit.has(row.pageId) },
      task: row.task ? { id: row.task.id, key: formatKey(row.task.workspace.taskPrefix ?? "TASK", row.task.number) } : null,
      privatePage: row.page.access === "PRIVATE",
    };
  });
}

// The pages among these whose content the viewer may edit.
export async function editablePages(db: Db, userId: string, pageIds: readonly string[]): Promise<Set<string>> {
  const editable = new Set<string>();
  for (const pageId of new Set(pageIds)) {
    try {
      const page = await requirePage(db, userId, pageId, "read");
      if (page.viewer.canEdit) editable.add(pageId);
    } catch (error) {
      if (!(error instanceof AppError)) throw error;
    }
  }
  return editable;
}

// Tells each owner's other tabs that their lists changed (personal; a
// private page's items only ever concern its creator, NFR-2).
export function emitOwnerTasks(workspaceId: string, pageId: string, ownerIds: Iterable<string | null>) {
  for (const userId of new Set(ownerIds)) {
    if (userId) emitLive({ k: "page.tasks", w: workspaceId, g: pageId, u: userId, s: "p" });
  }
}

type SetDoneInput = z.infer<typeof setActionItemDoneInputSchema>;
type FollowUpsInput = z.infer<typeof decisionFollowUpsInputSchema>;

export const pageTaskService = {
  // My action items (FR-69): open items assigned to me in pages I can read,
  // by due date (undated last). Opening the list counts as seeing them.
  async mine(userId: string, input: MyActionItemsInput, now = new Date()): Promise<ActionItem[]> {
    const where: Prisma.PageTaskWhereInput = {
      assigneeId: userId,
      ...(input.includeDone ? {} : { checked: false }),
      ...(input.workspaceId ? { workspaceId: input.workspaceId } : {}),
      page: readablePageWhere(userId),
    };
    const rows = await prisma.pageTask.findMany({
      where,
      orderBy: [{ checked: "asc" }, { dueOn: { sort: "asc", nulls: "last" } }, { createdAt: "asc" }],
      take: LIST_LIMIT,
      select: { ...taskSelect, seenAt: true },
    });
    const unseen = rows.filter((row) => !row.seenAt && !row.checked);
    if (unseen.length) {
      await prisma.pageTask.updateMany({ where: { id: { in: unseen.map((row) => row.id) }, seenAt: null }, data: { seenAt: now } });
      // "Needs you" in other tabs drops the items that were only there as new.
      const byWorkspace = new Map(unseen.map((row) => [row.workspaceId, row.pageId]));
      for (const [workspaceId, pageId] of byWorkspace) emitOwnerTasks(workspaceId, pageId, [userId]);
    }
    return toActionItems(prisma, userId, rows, new Set());
  },

  // Done from Needs you, My action items, the meeting panel or Follow-ups
  // (FR-69): ticks (or unticks) the to-do in the page for every open copy.
  async setDone(userId: string, input: SetDoneInput): Promise<ActionItem> {
    const task = await prisma.pageTask.findUnique({ where: { id: input.taskId }, select: { id: true, pageId: true, blockId: true, assigneeId: true, workspaceId: true } });
    if (!task) throw new AppError("NOT_FOUND", TASK_NOT_FOUND);
    let page;
    try {
      page = await requirePage(prisma, userId, task.pageId, "read");
    } catch (error) {
      // An item in a page the caller cannot read does not exist for them.
      if (error instanceof AppError && error.code === "NOT_FOUND") throw new AppError("NOT_FOUND", TASK_NOT_FOUND);
      throw error;
    }
    if (page.archivedAt) throw new AppError("FORBIDDEN", PAGE_IN_TRASH);
    if (task.assigneeId !== userId && !page.viewer.canEdit) throw new AppError("FORBIDDEN", TICK_REFUSED);

    const outcome = { gone: false };
    await editPageDoc(task.pageId, { userId }, (fragment) => {
      const found = findBlock(fragment, task.blockId);
      if (!found || found.element.nodeName !== "taskItem") { outcome.gone = true; return; }
      // Already in the asked state: nothing to store or relay.
      if ((found.element.getAttribute("checked") as unknown) === input.done) return;
      setBlockAttrs(fragment, task.blockId, { checked: input.done });
    });
    // The projection follows at once, so every list shows the tick.
    await derivePage(task.pageId, { force: true });
    if (outcome.gone) throw new AppError("NOT_FOUND", TASK_GONE);

    const row = await prisma.pageTask.findUnique({ where: { pageId_blockId: { pageId: task.pageId, blockId: task.blockId } }, select: taskSelect });
    if (!row) throw new AppError("NOT_FOUND", TASK_GONE);
    // derive tells owners whose items changed; the caller's own tabs refresh too.
    if (page.access !== "PRIVATE" || userId === page.createdById) emitOwnerTasks(task.workspaceId, task.pageId, [userId]);
    const [item] = await toActionItems(prisma, userId, [row], page.viewer.canEdit ? new Set([task.pageId]) : new Set());
    return item!;
  },

  // A decision's Follow-ups (FR-68): to-dos marked "Follow-up for" it, in
  // pages the viewer can read, open ones first, then by due date.
  async forDecision(userId: string, input: FollowUpsInput): Promise<ActionItem[]> {
    const member = await prisma.workspaceMember.findFirst({ where: fullMemberWhere(input.workspaceId, userId), select: { role: true } });
    if (!member) throw new AppError("NOT_FOUND", "Decision not found.");
    const rows = await prisma.pageTask.findMany({
      where: { decisionId: input.decisionId, workspaceId: input.workspaceId, page: readablePageWhere(userId) },
      orderBy: [{ checked: "asc" }, { dueOn: { sort: "asc", nulls: "last" } }, { createdAt: "asc" }],
      take: LIST_LIMIT,
      select: taskSelect,
    });
    const canEdit = await editablePages(prisma, userId, rows.map((row) => row.pageId));
    return toActionItems(prisma, userId, rows, canEdit);
  },
};
