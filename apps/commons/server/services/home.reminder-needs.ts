import { prisma } from "../db/prisma";
import type { NeedItem, NeedProvider } from "./home.service";
import { describeReminderTargets, firstLine, reminderTitle } from "./reminder.targets";
import { hasFullMember } from "../enterprise/membership";

// "Needs you" items for reminders (real time FRD, F12, FR-46): fired, not done
// reminders as REMINDER items with reminderId set, until Done or Snooze. The
// card links to the item while the owner can still see it, and to the
// reminders list otherwise.
const LIMIT = 100;

export const reminderNeeds: NeedProvider = async ({ userId }) => {
  const rows = await prisma.reminder.findMany({
    where: { userId, status: "FIRED", workspace: { members: hasFullMember(userId) } },
    orderBy: { firedAt: "desc" },
    take: LIMIT,
    select: {
      id: true, workspaceId: true, note: true, remindAt: true, firedAt: true,
      messageId: true, commentId: true, discussionId: true, decisionId: true,
      workspace: { select: { id: true, name: true } },
    },
  });
  if (!rows.length) return [];
  const views = await describeReminderTargets(userId, rows);
  return rows.map((row): NeedItem => {
    const view = views.get(row.id);
    const links = view?.links;
    return {
      id: `reminder:${row.id}`,
      kind: "REMINDER",
      workspace: row.workspace,
      title: reminderTitle(row.note, view),
      actor: "Commons",
      discussionId: links?.discussionId ?? null,
      decisionId: links?.decisionId ?? null,
      conversationId: links?.conversationId ?? null,
      messageId: links?.messageId ?? null,
      reminderId: row.id,
      at: row.firedAt ?? row.remindAt,
      notificationId: null,
      // With a note, the card also shows what it is about.
      excerpt: row.note && view?.preview ? firstLine(view.preview, 240) : null,
      outcome: null,
      rationale: null,
      reviews: null,
      decisionVersion: null,
      replyToCommentId: links?.commentId ?? null,
    };
  });
};
