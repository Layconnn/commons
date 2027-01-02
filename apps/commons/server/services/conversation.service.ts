import {
  defaultNotifyLevel,
  type ConversationDetail,
  type ConversationPerson,
  type ConversationSummary,
  type GetConversationInput,
  type HideConversationInput,
  type ListConversationsInput,
  type MarkConversationReadInput,
  type MarkConversationUnreadInput,
  type SetConversationNotifyLevelInput,
} from "@repo/validators/conversation";
import type { ConversationKind, ConversationNotifyLevel } from "../../app/generated/prisma/client";

import { conversationLabel } from "../../lib/realtime/labels";
import { UNREAD_CAP } from "../../lib/realtime/limits";
import { prisma } from "../db/prisma";
import { AppError } from "../errors/app-error";
import { emitLive } from "../live/publish";
import { activityActorLabel } from "./activity.service";
import { CONVERSATION_NOT_FOUND, isChannelSteward, requireConversation, type AccessibleConversation } from "./conversation.access";
import { getMembershipRole } from "./workspace.access";

// Conversations for the sidebar and the conversation page (real time TDD,
// APIs; FRD FR-10, FR-14, FR-24, FR-25): summaries with unread and mention
// counts, the page's detail and permissions, and each participant's read
// point, level and "Close". Every read goes through requireConversation, so a
// private conversation answers NOT_FOUND to anyone outside it (NFR-2, NFR-7).

type Counts = { conversationId: string; unread: number; mentions: number };

type PersonRow = { id: string; name: string | null; username: string; avatarKey: string | null };

const personSelect = { id: true, name: true, username: true, avatarKey: true } as const;

export function toPerson(user: PersonRow): ConversationPerson {
  return { id: user.id, label: activityActorLabel(user), username: user.username, avatarKey: user.avatarKey };
}

const isChannel = (kind: ConversationKind) => kind === "PUBLIC_CHANNEL" || kind === "PRIVATE_CHANNEL";

// Unread = others' non-deleted messages after the read point (system lines do
// not count); mentions = those naming the reader, including @channel and
// @here. Both stop at UNREAD_CAP, shown as "99+" (FR-24, TDD Performance).
export async function countsFor(userId: string, conversationIds: string[]): Promise<Map<string, Counts>> {
  if (!conversationIds.length) return new Map();
  const rows = await prisma.$queryRaw<Counts[]>`
    SELECT cm."conversationId",
      (SELECT count(*)::int FROM (
        SELECT 1 FROM "Message" m
        WHERE m."conversationId" = cm."conversationId" AND m."createdAt" > cm."lastReadAt"
          AND m."deletedAt" IS NULL AND m."kind" <> 'SYSTEM' AND m."authorId" IS DISTINCT FROM cm."userId"
        LIMIT ${UNREAD_CAP}
      ) unread) AS "unread",
      (SELECT count(*)::int FROM (
        SELECT 1 FROM "MessageMention" mm JOIN "Message" m ON m."id" = mm."messageId"
        WHERE mm."userId" = cm."userId" AND mm."conversationId" = cm."conversationId" AND mm."createdAt" > cm."lastReadAt"
          AND m."deletedAt" IS NULL
        LIMIT ${UNREAD_CAP}
      ) mentioned) AS "mentions"
    FROM "ConversationMember" cm
    WHERE cm."userId" = ${userId} AND cm."conversationId" = ANY(${conversationIds}::text[])
  `;
  return new Map(rows.map((row) => [row.conversationId, row]));
}

type ConversationRow = {
  id: string;
  workspaceId: string;
  kind: ConversationKind;
  name: string | null;
  isGeneral: boolean;
  archivedAt: Date | null;
  memberCount: number;
  lastMessageAt: Date | null;
  members: Array<{ membership: { user: PersonRow } }>;
};

function summarize(row: ConversationRow, viewer: PersonRow, membership: { notifyLevel: ConversationNotifyLevel | null } | null, counts: Counts | undefined): ConversationSummary {
  const people = row.members.map((member) => member.membership.user);
  const others = people.filter((person) => person.id !== viewer.id).map(toPerson);
  const self = row.kind === "DIRECT" && others.length === 0;
  return {
    id: row.id,
    workspaceId: row.workspaceId,
    kind: row.kind,
    name: row.name,
    label: conversationLabel({ kind: row.kind, name: row.name, others, self: { label: activityActorLabel(viewer) } }),
    isGeneral: row.isGeneral,
    archived: Boolean(row.archivedAt),
    memberCount: row.memberCount,
    lastMessageAt: row.lastMessageAt,
    unreadCount: counts?.unread ?? 0,
    mentionCount: counts?.mentions ?? 0,
    notifyLevel: membership?.notifyLevel ?? defaultNotifyLevel(row.kind),
    participants: isChannel(row.kind) ? [] : others,
    self,
  };
}

const rowSelect = {
  id: true, workspaceId: true, kind: true, name: true, isGeneral: true, archivedAt: true, memberCount: true, lastMessageAt: true,
  members: { select: { membership: { select: { user: { select: personSelect } } } }, orderBy: { joinedAt: "asc" } },
} as const;

async function viewerOf(userId: string): Promise<PersonRow> {
  const viewer = await prisma.user.findUnique({ where: { id: userId }, select: personSelect });
  if (!viewer) throw new AppError("NOT_FOUND", CONVERSATION_NOT_FOUND);
  return viewer;
}

// Channels list no people; direct and group messages list everyone.
function withoutChannelPeople<T extends { kind: ConversationKind; members: unknown[] }>(row: T): T {
  return isChannel(row.kind) ? { ...row, members: [] } : row;
}

// The page's permissions (FRD Permissions): stewards are the creator or a
// manager; #general cannot be left, renamed, archived or emptied (FR-8).
export function permissionsFor(conversation: AccessibleConversation, userId: string): ConversationDetail["can"] {
  const channel = isChannel(conversation.kind);
  const open = !conversation.archivedAt;
  const steward = channel && isChannelSteward(conversation, userId);
  // A guest reads and posts in a channel shared with them, and nothing else (H7 FR-20).
  if (conversation.role === "GUEST") {
    return { post: conversation.participant && open, join: false, leave: false, addPeople: false, removePeople: false, rename: false, editTopic: false, archive: false };
  }
  return {
    post: conversation.participant && open,
    join: !conversation.participant && conversation.kind === "PUBLIC_CHANNEL" && open,
    leave: conversation.participant && !conversation.isGeneral && conversation.kind !== "DIRECT",
    addPeople: channel && conversation.participant && open,
    removePeople: steward && !conversation.isGeneral && open,
    rename: steward && !conversation.isGeneral && open,
    editTopic: channel && conversation.participant && open,
    archive: steward && !conversation.isGeneral,
  };
}

// The participant's own sidebar and Inbox refresh (personal, never on ws:).
function emitRead(conversation: { id: string; workspaceId: string }, userId: string) {
  emitLive({ k: "conversation.read", w: conversation.workspaceId, u: userId, t: conversation.id, s: "p", by: userId });
}

async function requireParticipant(userId: string, input: { workspaceId: string; conversationId: string }) {
  const conversation = await requireConversation(prisma, userId, input.conversationId, "read", { workspaceId: input.workspaceId, guests: true });
  if (!conversation.participant) throw new AppError("FORBIDDEN", "Join the channel first.");
  return conversation;
}

export const conversationService = {
  // The sidebar (FR-10, FR-14): every conversation the member takes part in,
  // except direct and group messages without a message yet and ones they
  // closed (until a newer message arrives, which clears hiddenAt).
  async list(userId: string, input: ListConversationsInput): Promise<ConversationSummary[]> {
    if (!(await getMembershipRole(input.workspaceId, userId))) throw new AppError("NOT_FOUND", "Workspace not found.");
    const [viewer, memberships] = await Promise.all([
      viewerOf(userId),
      prisma.conversationMember.findMany({
        where: {
          userId, workspaceId: input.workspaceId, hiddenAt: null,
          conversation: { OR: [{ kind: { in: ["PUBLIC_CHANNEL", "PRIVATE_CHANNEL"] } }, { lastMessageAt: { not: null } }] },
        },
        select: { notifyLevel: true, conversation: { select: rowSelect } },
      }),
    ]);
    const counts = await countsFor(userId, memberships.map((row) => row.conversation.id));
    return memberships
      .map((row) => summarize(withoutChannelPeople(row.conversation), viewer, row, counts.get(row.conversation.id)))
      .sort((a, b) => {
        // Channels by name, then direct messages by their latest message.
        const channelA = isChannel(a.kind); const channelB = isChannel(b.kind);
        if (channelA !== channelB) return channelA ? -1 : 1;
        if (channelA) return (a.name ?? "").localeCompare(b.name ?? "");
        return (b.lastMessageAt?.getTime() ?? 0) - (a.lastMessageAt?.getTime() ?? 0);
      });
  },

  // The conversation page (F2 to F5): a public channel is readable by every
  // member; anything else only by participants.
  async get(userId: string, input: GetConversationInput): Promise<ConversationDetail> {
    const access = await requireConversation(prisma, userId, input.conversationId, "read", { workspaceId: input.workspaceId, guests: true });
    const [viewer, row, counts] = await Promise.all([
      viewerOf(userId),
      prisma.conversation.findUniqueOrThrow({
        where: { id: access.id },
        select: { ...rowSelect, topic: true, description: true, createdByLabel: true, createdAt: true },
      }),
      access.participant ? countsFor(userId, [access.id]) : Promise.resolve(new Map<string, Counts>()),
    ]);
    const summary = summarize(withoutChannelPeople(row), viewer, access.membership, counts.get(access.id));
    return {
      ...summary,
      topic: row.topic,
      description: row.description,
      createdByLabel: row.createdByLabel,
      createdAt: row.createdAt,
      archivedAt: row.archivedAt,
      participant: access.participant,
      lastReadAt: access.membership?.lastReadAt ?? null,
      can: permissionsFor(access, userId),
    };
  },

  // Read up to a message the reader has seen (or everything), never backwards,
  // and mark that conversation's message notifications read (FR-24, FR-65).
  // Every tab and device of the reader hears it through conversation.read.
  async markRead(userId: string, input: MarkConversationReadInput): Promise<{ lastReadAt: Date | null }> {
    const conversation = await requireConversation(prisma, userId, input.conversationId, "read", { workspaceId: input.workspaceId, guests: true });
    // Reading a public channel you have not joined keeps no read point.
    if (!conversation.participant || !conversation.membership) return { lastReadAt: null };
    let readTo = new Date();
    if (input.messageId) {
      const message = await prisma.message.findFirst({ where: { id: input.messageId, conversationId: conversation.id }, select: { createdAt: true } });
      if (!message) throw new AppError("NOT_FOUND", "Message not found.");
      readTo = message.createdAt;
    }
    const moved = await prisma.conversationMember.updateMany({
      where: { conversationId: conversation.id, userId, lastReadAt: { lt: readTo } },
      data: { lastReadAt: readTo },
    });
    const notifications = await prisma.notification.updateMany({
      where: { recipientUserId: userId, conversationId: conversation.id, readAt: null },
      data: { readAt: new Date() },
    });
    if (moved.count || notifications.count) emitRead(conversation, userId);
    if (notifications.count) emitLive({ k: "notification.read", u: userId, by: userId });
    return { lastReadAt: moved.count ? readTo : conversation.membership.lastReadAt };
  },

  // "Mark unread" on a message: the read point moves to just before it (FR-24).
  async markUnread(userId: string, input: MarkConversationUnreadInput): Promise<{ lastReadAt: Date }> {
    const conversation = await requireParticipant(userId, input);
    const message = await prisma.message.findFirst({ where: { id: input.messageId, conversationId: conversation.id }, select: { createdAt: true } });
    if (!message) throw new AppError("NOT_FOUND", "Message not found.");
    const lastReadAt = new Date(message.createdAt.getTime() - 1);
    await prisma.conversationMember.update({ where: { conversationId_userId: { conversationId: conversation.id, userId } }, data: { lastReadAt } });
    emitRead(conversation, userId);
    return { lastReadAt };
  },

  // All messages, Mentions or Nothing (FR-25); null goes back to the default.
  async setNotifyLevel(userId: string, input: SetConversationNotifyLevelInput): Promise<{ notifyLevel: ConversationNotifyLevel }> {
    const conversation = await requireParticipant(userId, input);
    await prisma.conversationMember.update({ where: { conversationId_userId: { conversationId: conversation.id, userId } }, data: { notifyLevel: input.level } });
    emitRead(conversation, userId);
    // The page's own detail shows the level too.
    emitLive({ k: "conversation.changed", w: conversation.workspaceId, u: userId, t: conversation.id, s: "p", by: userId });
    return { notifyLevel: input.level };
  },

  // "Close" in the sidebar until a newer message arrives (FR-14).
  async hide(userId: string, input: HideConversationInput): Promise<{ hidden: true }> {
    const conversation = await requireParticipant(userId, input);
    await prisma.conversationMember.update({ where: { conversationId_userId: { conversationId: conversation.id, userId } }, data: { hiddenAt: new Date() } });
    emitRead(conversation, userId);
    return { hidden: true };
  },
};
