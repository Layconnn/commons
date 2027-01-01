import { prisma } from "../db/prisma";
import { readablePageWhere } from "../pages/page.access";
import { activityActorLabel } from "./activity.service";
import type { NeedItem, NeedProvider } from "./home.service";
import { hasFullMember } from "../enterprise/membership";

// "Needs you" items for pages (knowledge TDD, Background work; FRD FR-38):
// unread PAGE_MENTION and PAGE_COMMENT notifications as PAGE_MENTION items
// with pageId set, for pages the member can still read. Done marks the
// notification read (home.dismiss); replying in the thread does too.

const LIMIT = 100;
const EXCERPT_LENGTH = 240;

// A one-line preview without Markdown syntax (like the Home's own excerpts;
// kept here so this module never imports home.service at load time).
function excerpt(text: string | null | undefined): string | null {
  if (!text) return null;
  const plain = text
    .replace(/```[\s\S]*?```/g, " ")
    .replace(/\[([^\]]*)\]\([^)]*\)/g, "$1")
    .replace(/^\s{0,3}(#{1,6}|>|[-*+]|\d+\.)\s+/gm, "")
    .replace(/\*\*|__|~~|[*`]/g, "")
    .replace(/\s+/g, " ")
    .trim();
  if (!plain) return null;
  return plain.length > EXCERPT_LENGTH ? `${plain.slice(0, EXCERPT_LENGTH - 1).trimEnd()}…` : plain;
}

const metaString = (metadata: unknown, key: string): string | null => {
  if (!metadata || typeof metadata !== "object" || Array.isArray(metadata)) return null;
  const value = (metadata as Record<string, unknown>)[key];
  return typeof value === "string" && value ? value : null;
};

export const pageMentionNeeds: NeedProvider = async ({ userId }) => {
  const rows = await prisma.notification.findMany({
    where: {
      recipientUserId: userId,
      readAt: null,
      type: { in: ["PAGE_MENTION", "PAGE_COMMENT"] },
      workspace: { members: hasFullMember(userId) },
      page: { is: readablePageWhere(userId) },
    },
    orderBy: { id: "desc" },
    take: LIMIT,
    select: {
      id: true, createdAt: true, pageId: true, metadata: true, message: true,
      workspace: { select: { id: true, name: true } },
      actor: { select: { name: true, username: true } },
      page: { select: { title: true } },
    },
  });
  // The words of the comment, when the notification is about one.
  const commentIds = [...new Set(rows.map((row) => metaString(row.metadata, "commentId")).filter((id): id is string => Boolean(id)))];
  const comments = commentIds.length
    ? new Map((await prisma.pageComment.findMany({ where: { id: { in: commentIds } }, select: { id: true, body: true, deletedAt: true } })).map((comment) => [comment.id, comment]))
    : new Map<string, { id: string; body: string; deletedAt: Date | null }>();

  return rows.flatMap((row): NeedItem[] => {
    if (!row.pageId || !row.page) return [];
    const commentId = metaString(row.metadata, "commentId");
    const comment = commentId ? comments.get(commentId) : undefined;
    // A deleted comment leaves nothing to answer.
    if (commentId && (!comment || comment.deletedAt)) return [];
    return [{
      id: `page:${row.id}`,
      kind: "PAGE_MENTION",
      workspace: row.workspace,
      title: row.page.title.trim() || "Untitled",
      actor: row.actor ? activityActorLabel(row.actor) : null,
      discussionId: null,
      decisionId: null,
      at: row.createdAt,
      notificationId: row.id,
      excerpt: excerpt(comment?.body) ?? row.message,
      outcome: null,
      rationale: null,
      reviews: null,
      decisionVersion: null,
      replyToCommentId: null,
      pageId: row.pageId,
      blockId: metaString(row.metadata, "blockId"),
    }];
  });
};
