import { formatDay, pageTitleOrUntitled } from "../../../lib/pages/labels";
import { prisma } from "../../db/prisma";
import { readersAmong } from "../../pages/page.access";
import type { NotificationJobData } from "../../queue/notification.queue";
import type { PageVerificationDueEvent } from "./events";

// PAGE_VERIFICATION_DUE for the owner on the expiry day in their time zone
// (knowledge FRD, FR-60); dedupe verify:<pageId>:<day>, so one per expiry
// however often the sweep runs. Planned only while the page is still
// verified until that day, still theirs and out of the trash, and only if
// they can still read it (FR-71). From Commons, like revisit reminders: there
// is no actor. Preferences (muted kinds, workspace levels) are applied by the
// caller.
export async function planVerificationDue(event: PageVerificationDueEvent): Promise<NotificationJobData[]> {
  const page = await prisma.page.findFirst({
    where: { id: event.pageId, workspaceId: event.workspaceId, ownerId: event.ownerId, archivedAt: null },
    select: { id: true, title: true, verifiedUntil: true },
  });
  if (!page?.verifiedUntil || page.verifiedUntil.toISOString().slice(0, 10) !== event.day) return [];
  if (!(await readersAmong(prisma, page.id, [event.ownerId])).length) return [];
  const title = pageTitleOrUntitled(page.title);
  return [{
    dedupeKey: `verify:${page.id}:${event.day}`,
    recipientUserId: event.ownerId,
    actorUserId: null,
    workspaceId: event.workspaceId,
    discussionId: null,
    commentId: null,
    pageId: page.id,
    type: "PAGE_VERIFICATION_DUE",
    message: `${title} needs review: its verification ran out on ${formatDay(page.verifiedUntil)}.`,
    metadata: { pageId: page.id, title, dueAt: event.day },
  }];
}
