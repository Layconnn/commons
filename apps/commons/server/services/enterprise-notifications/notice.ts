import { fullMemberIds } from "../../enterprise/membership";
import { prismaTx } from "../../db/prisma";
import type { NotificationJobData } from "../../queue/notification.queue";
import type { EnterpriseNoticeEvent } from "./events";

// One notification per named person who is still a full member (H7 FR-77);
// nobody is told about what they did themselves, except that their export or
// import is ready. Preferences are applied by the caller.
export async function planEnterpriseNotice(event: EnterpriseNoticeEvent): Promise<NotificationJobData[]> {
  const own = event.type === "EXPORT_READY" || event.type === "IMPORT_FINISHED";
  const ids = [...new Set(event.recipientUserIds)].filter((userId) => own || userId !== event.actorUserId);
  if (!ids.length) return [];
  const members = await fullMemberIds(prismaTx, event.workspaceId, ids);
  return members.map((userId) => ({
    dedupeKey: ["notification", event.type, userId, event.workspaceId, event.dedupeKey].join(":"),
    recipientUserId: userId,
    actorUserId: event.actorUserId,
    workspaceId: event.workspaceId,
    discussionId: null,
    commentId: null,
    type: event.type,
    message: event.message,
    metadata: event.metadata,
  }));
}
