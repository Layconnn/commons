import { dueLabel } from "../../lib/pages/meeting";
import { prisma } from "../db/prisma";
import { readablePageWhere } from "../pages/page.access";
import type { NeedItem, NeedProvider } from "./home.service";

// "Needs you" items for action items (knowledge FRD, FR-69): open to-dos
// assigned to the member that are due today or overdue, or not yet seen, as
// PAGE_TASK items with pageId (and the task) set. They leave when ticked
// (Done here, in My action items or in the page) or, for undated new ones,
// once seen. The card names whoever assigned it (the notification's actor).
const LIMIT = 100;

export const pageTaskNeeds: NeedProvider = async ({ userId, today }) => {
  const rows = await prisma.pageTask.findMany({
    where: {
      assigneeId: userId,
      checked: false,
      page: readablePageWhere(userId),
      OR: [{ dueOn: { lte: today } }, { seenAt: null }],
    },
    orderBy: [{ dueOn: { sort: "asc", nulls: "last" } }, { createdAt: "desc" }],
    take: LIMIT,
    select: {
      id: true, pageId: true, blockId: true, text: true, dueOn: true, createdAt: true,
      page: { select: { title: true, workspace: { select: { id: true, name: true } } } },
    },
  });
  if (!rows.length) return [];
  const notices = await prisma.notification.findMany({
    where: { recipientUserId: userId, type: "PAGE_TASK_ASSIGNED", dedupeKey: { in: rows.map((row) => `page-task:${row.id}:${userId}`) } },
    select: { dedupeKey: true, actor: { select: { name: true, username: true } } },
  });
  const actorByKey = new Map(notices.map((notice) => [notice.dedupeKey, notice.actor ? notice.actor.name?.trim() || notice.actor.username : null]));
  return rows.map((row): NeedItem => {
    const due = dueLabel(row.dueOn, today);
    return {
      id: `page-task:${row.id}`,
      kind: "PAGE_TASK",
      workspace: row.page.workspace,
      title: row.page.title.trim() || "Untitled",
      actor: actorByKey.get(`page-task:${row.id}:${userId}`) ?? null,
      discussionId: null,
      decisionId: null,
      pageId: row.pageId,
      blockId: row.blockId,
      taskId: row.id,
      at: row.dueOn ?? row.createdAt,
      notificationId: null,
      excerpt: [row.text || "An action item", due].filter(Boolean).join(" · "),
      outcome: null,
      rationale: null,
      reviews: null,
      decisionVersion: null,
      replyToCommentId: null,
    };
  });
};
