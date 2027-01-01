import { defaultNotifyLevel } from "@repo/validators/conversation";

import { conversationLabel } from "../../lib/realtime/labels";
import { prisma, prismaTx } from "../db/prisma";
import type { NotificationJobData } from "../queue/notification.queue";
import { extractMentions, normalizeUsername } from "../utils/mentions";
import { teamMentionRecipients } from "../teams/team-mentions";
import { activityActorLabel } from "./activity.service";

// Message notifications (real time TDD, Background work; FRD FR-23, FR-25,
// FR-65). The queue consumer expands a message_created event here:
// DIRECT_MESSAGE or CHANNEL_MESSAGE once per unread burst (dedupe key
// msg:<conversationId>:<recipient>:<lastReadAt epoch>, so a new burst starts
// after each read), and MENTION once per message and person
// (mention:<messageId>:<recipient>). An edit sends the same event with the
// people it newly mentioned, and plans only their mentions. Preferences
// (muted kinds, workspace levels) are applied by the caller.
export type MessageCreatedEvent = {
  kind: "message_created";
  requestId: string;
  actorUserId: string;
  workspaceId: string;
  conversationId: string;
  messageId: string;
  occurredAt: string;
  // An edit (FR-18): when it happened, and who it newly mentions.
  editedAt?: string;
  mentionUserIds?: string[];
  // The teams an edit newly mentions (H7 FR-10).
  mentionTeamHandles?: string[];
};

export async function planMessageDeliveries(event: MessageCreatedEvent): Promise<NotificationJobData[]> {
  const message = await prisma.message.findFirst({
    where: { id: event.messageId, conversationId: event.conversationId, workspaceId: event.workspaceId },
    select: {
      id: true, authorId: true, authorLabel: true, kind: true, body: true, createdAt: true, deletedAt: true,
      author: { select: { name: true, username: true } },
      mentions: { select: { userId: true } },
      conversation: {
        select: {
          id: true, kind: true, name: true,
          members: { select: { userId: true, notifyLevel: true, lastReadAt: true, membership: { select: { user: { select: { name: true, username: true } } } } } },
        },
      },
    },
  });
  // Deleted before the job ran, or a system line: nobody hears about it.
  if (!message || message.deletedAt || message.kind === "SYSTEM") return [];
  const conversation = message.conversation;
  const actorLabel = message.author ? activityActorLabel(message.author) : message.authorLabel;
  const channel = conversation.kind === "PUBLIC_CHANNEL" || conversation.kind === "PRIVATE_CHANNEL";
  const named = new Set(extractMentions(message.body).map(normalizeUsername));
  const mentioned = new Set(message.mentions.map((mention) => mention.userId));
  const onlyMentions = event.mentionUserIds ? new Set(event.mentionUserIds) : null;
  const participants = new Map(conversation.members.map((member) => [member.userId, member]));

  // Where it happened, as the recipient sees it: channels by name (only
  // participants, or any member for a public channel, get here), direct and
  // group messages by who else is in them.
  const placeFor = (recipientId: string) => {
    if (channel) return `#${conversation.name ?? ""}`;
    if (conversation.kind === "DIRECT") return "a direct message";
    const others = conversation.members.filter((member) => member.userId !== recipientId).map((member) => ({ label: activityActorLabel(member.membership.user) }));
    return conversationLabel({ kind: conversation.kind, name: null, others });
  };

  const base = {
    actorUserId: event.actorUserId,
    workspaceId: event.workspaceId,
    discussionId: null,
    commentId: null,
    conversationId: conversation.id,
    messageId: message.id,
    metadata: { conversationId: conversation.id, messageId: message.id },
  };
  const deliveries: NotificationJobData[] = [];

  // Mentions: participants by their level (Nothing keeps only mentions by
  // name, FR-25), and, in a public channel, members who are not in it.
  for (const userId of mentioned) {
    if (userId === message.authorId || (onlyMentions && !onlyMentions.has(userId))) continue;
    const member = participants.get(userId);
    if (!member && conversation.kind !== "PUBLIC_CHANNEL") continue;
    if (member) {
      const level = member.notifyLevel ?? defaultNotifyLevel(conversation.kind);
      const byName = named.has(normalizeUsername(member.membership.user.username));
      if (level === "NOTHING" && !byName) continue;
      // Already read past it on another device.
      if (!onlyMentions && member.lastReadAt.getTime() >= message.createdAt.getTime()) continue;
    }
    deliveries.push({
      ...base,
      dedupeKey: `mention:${message.id}:${userId}`,
      recipientUserId: userId,
      type: "MENTION",
      message: `${actorLabel} mentioned you in ${placeFor(userId)}.`,
    });
  }
  // H7 (team mentions, FR-10): participants only, and not someone who set
  // Nothing (they keep mentions by name). An edit plans the teams it adds, for
  // people who had already read past the message too, like a name it adds.
  const teamMentions = await teamMentionRecipients(prismaTx, {
    workspaceId: event.workspaceId, text: event.editedAt ? (event.mentionTeamHandles ?? []).map((handle) => `@${handle}`).join(" ") : message.body, writerId: message.authorId ?? event.actorUserId, alreadyMentioned: [...mentioned],
    canRead: async (userIds) => userIds.filter((userId) => {
      const member = participants.get(userId);
      return Boolean(member && (member.notifyLevel ?? defaultNotifyLevel(conversation.kind)) !== "NOTHING" && (event.editedAt || member.lastReadAt.getTime() < message.createdAt.getTime()));
    }),
  });
  for (const { userId, teamHandle } of teamMentions) {
    if (mentioned.has(userId)) continue;
    mentioned.add(userId);
    deliveries.push({
      ...base,
      // One per message and person, so an edit never tells them again.
      dedupeKey: `mention:${message.id}:${userId}`,
      recipientUserId: userId,
      type: "MENTION",
      message: `${actorLabel} mentioned @${teamHandle} in ${placeFor(userId)}.`,
    });
  }
  if (onlyMentions) return deliveries;

  // Everyone else in it on All messages (the default for direct and group
  // messages): one notification per unread burst.
  for (const member of conversation.members) {
    if (member.userId === message.authorId || mentioned.has(member.userId)) continue;
    const level = member.notifyLevel ?? defaultNotifyLevel(conversation.kind);
    if (level !== "ALL") continue;
    if (member.lastReadAt.getTime() >= message.createdAt.getTime()) continue;
    deliveries.push({
      ...base,
      dedupeKey: `msg:${conversation.id}:${member.userId}:${member.lastReadAt.getTime()}`,
      recipientUserId: member.userId,
      type: channel ? "CHANNEL_MESSAGE" : "DIRECT_MESSAGE",
      message: channel
        ? `New messages in ${placeFor(member.userId)} from ${actorLabel}.`
        : conversation.kind === "DIRECT" ? `${actorLabel} sent you a message.` : `${actorLabel} sent a message to ${placeFor(member.userId)}.`,
    });
  }
  return deliveries;
}
