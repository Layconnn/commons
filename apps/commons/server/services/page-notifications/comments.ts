import { prisma, prismaTx } from "../../db/prisma";
import { readersAmong } from "../../pages/page.access";
import type { NotificationJobData } from "../../queue/notification.queue";
import { teamMentionRecipients } from "../../teams/team-mentions";
import { extractMentions } from "../../utils/mentions";
import { activityActorLabel } from "../activity.service";
import type { PageCommentEvent } from "./events";

// PAGE_COMMENT for the page owner and the thread's earlier participants (one
// per thread until read; dedupe page-comment:<threadId>:<recipient>:<n>), and
// PAGE_MENTION for members mentioned in the comment who can read the page
// (knowledge FRD, FR-38). Never the author.
//
// n is the number of the thread's comments the recipient had seen when they
// last read its notification (0 before any), so a thread with an unread
// notification adds nothing, and the first comment after a read starts a new
// one. A mentioned member gets the mention instead of the comment
// notification (dedupe page-comment-mention:<commentId>:<recipient>). Every
// recipient is filtered through requirePage(read), so a private page, or a
// Locked page someone lost, notifies nobody. Preferences (muted kinds,
// workspace levels) are applied by the caller.
export async function planPageComment(event: PageCommentEvent): Promise<NotificationJobData[]> {
  const comment = await prisma.pageComment.findFirst({
    where: { id: event.commentId, threadId: event.threadId, workspaceId: event.workspaceId },
    select: {
      id: true, authorId: true, authorLabel: true, body: true, createdAt: true, deletedAt: true,
      author: { select: { name: true, username: true } },
      thread: {
        select: {
          id: true, pageId: true, blockId: true, createdById: true,
          page: { select: { id: true, title: true, ownerId: true, archivedAt: true } },
          comments: { select: { id: true, authorId: true, createdAt: true } },
        },
      },
    },
  });
  // Deleted before the job ran, or a page in the trash: nobody hears about it.
  if (!comment || comment.deletedAt || comment.thread.pageId !== event.pageId || comment.thread.page.archivedAt) return [];
  const { thread } = comment;
  const page = thread.page;
  const author = comment.authorId;
  const actor = comment.author ? activityActorLabel(comment.author) : comment.authorLabel;
  const title = page.title.trim() || "Untitled";
  // Comments up to this one: later ones plan their own notifications.
  const upTo = thread.comments.filter((item) => item.createdAt.getTime() <= comment.createdAt.getTime());
  const first = upTo.length <= 1;
  const base = {
    actorUserId: event.actorUserId,
    workspaceId: event.workspaceId,
    discussionId: null,
    commentId: null,
    pageId: page.id,
    metadata: { pageId: page.id, threadId: thread.id, commentId: comment.id, blockId: thread.blockId },
  };

  // Mentioned members of the workspace, by username.
  const usernames = extractMentions(comment.body);
  const mentioned = usernames.length
    // membership: guest-aware (readersAmong below keeps only people who can read the page)
    ? (await prisma.workspaceMember.findMany({ where: { workspaceId: event.workspaceId, user: { username: { in: usernames, mode: "insensitive" } } }, select: { userId: true } }))
      .map((member) => member.userId).filter((userId) => userId !== author)
    : [];
  // H7 slot (team mentions, FR-10): row 2 fills teamMentionRecipients's body.
  const teamMentions = new Map((await teamMentionRecipients(prismaTx, {
    workspaceId: event.workspaceId, text: comment.body, writerId: author ?? event.actorUserId, alreadyMentioned: mentioned,
    canRead: (userIds) => readersAmong(prisma, page.id, userIds),
  })).map(({ userId, teamHandle }) => [userId, teamHandle] as const));
  for (const userId of teamMentions.keys()) if (!mentioned.includes(userId)) mentioned.push(userId);
  const participants = [page.ownerId, thread.createdById, ...upTo.filter((item) => item.id !== comment.id).map((item) => item.authorId)]
    .filter((userId): userId is string => typeof userId === "string" && userId !== author && !mentioned.includes(userId));

  const [mentionReaders, participantReaders] = await Promise.all([
    readersAmong(prisma, page.id, mentioned),
    readersAmong(prisma, page.id, participants),
  ]);
  const deliveries: NotificationJobData[] = mentionReaders.map((userId) => ({
    ...base,
    dedupeKey: `page-comment-mention:${comment.id}:${userId}`,
    recipientUserId: userId,
    type: "PAGE_MENTION",
    message: `${actor} mentioned ${teamMentions.has(userId) ? `@${teamMentions.get(userId)}` : "you"} in a comment on ${title}.`,
  }));

  for (const userId of participantReaders) {
    const last = await prisma.notification.findFirst({
      where: { recipientUserId: userId, type: "PAGE_COMMENT", pageId: page.id, metadata: { path: ["threadId"], equals: thread.id } },
      orderBy: [{ createdAt: "desc" }, { id: "desc" }],
      select: { readAt: true },
    });
    // One per thread until read.
    if (last && !last.readAt) continue;
    const readAt = last?.readAt?.getTime();
    const seen = readAt === undefined ? 0 : upTo.filter((item) => item.createdAt.getTime() <= readAt).length;
    deliveries.push({
      ...base,
      dedupeKey: `page-comment:${thread.id}:${userId}:${seen}`,
      recipientUserId: userId,
      type: "PAGE_COMMENT",
      message: first ? `${actor} commented on ${title}.` : `${actor} replied to a comment on ${title}.`,
    });
  }
  return deliveries;
}
