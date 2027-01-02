import { conversationLabel } from "../../lib/realtime/labels";
import { prisma } from "../db/prisma";
import { activityActorLabel } from "./activity.service";
import type { NeedItem, NeedProvider } from "./home.service";
import { hasFullMember } from "../enterprise/membership";

// "Needs you" items for messages (real time TDD; FRD FR-24, FR-65): unread
// direct messages and mentions in conversations, as DIRECT_MESSAGE and
// MESSAGE_MENTION items with conversationId and messageId set. They come from
// the unread notifications, so reading the conversation (which marks them
// read) or Done clears them. Only conversations the member can still read
// count: a private one they left drops out (NFR-2).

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

export const messageNeeds: NeedProvider = async ({ userId }) => {
  const rows = await prisma.notification.findMany({
    where: {
      recipientUserId: userId,
      readAt: null,
      type: { in: ["DIRECT_MESSAGE", "MENTION"] },
      conversationId: { not: null },
      workspace: { members: hasFullMember(userId) },
      conversation: { OR: [{ kind: "PUBLIC_CHANNEL" }, { members: { some: { userId } } }] },
    },
    orderBy: { id: "desc" },
    take: LIMIT,
    select: {
      id: true, type: true, createdAt: true, conversationId: true, messageId: true,
      workspace: { select: { id: true, name: true } },
      actor: { select: { name: true, username: true } },
      messageRef: { select: { body: true, deletedAt: true } },
      conversation: {
        select: { kind: true, name: true, members: { where: { userId: { not: userId } }, select: { membership: { select: { user: { select: { name: true, username: true } } } } } } },
      },
    },
  });
  return rows.flatMap((row): NeedItem[] => {
    if (!row.conversation || !row.conversationId) return [];
    // A deleted message leaves nothing to answer.
    if (row.messageRef?.deletedAt) return [];
    const others = row.conversation.members.map((member) => ({ label: activityActorLabel(member.membership.user) }));
    return [{
      id: `message:${row.id}`,
      kind: row.type === "DIRECT_MESSAGE" ? "DIRECT_MESSAGE" : "MESSAGE_MENTION",
      workspace: row.workspace,
      title: conversationLabel({ kind: row.conversation.kind, name: row.conversation.name, others }),
      actor: row.actor ? activityActorLabel(row.actor) : null,
      discussionId: null,
      decisionId: null,
      at: row.createdAt,
      notificationId: row.id,
      excerpt: excerpt(row.messageRef?.body),
      outcome: null,
      rationale: null,
      reviews: null,
      decisionVersion: null,
      replyToCommentId: null,
      conversationId: row.conversationId,
      messageId: row.messageId,
    }];
  });
};
