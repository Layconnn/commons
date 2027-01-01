import type { ConversationKind, ConversationNotifyLevel, Prisma, WorkspaceRole } from "../../app/generated/prisma/client";

import { AppError } from "../errors/app-error";
import { guestConversationAccess } from "../guests/guest-access";
import { accessMemberWhere } from "../enterprise/membership";

// Who may see and post in a conversation (real time TDD, "Shared server
// modules"; FRD Permissions, NFR-7). Every H3 service goes through
// requireConversation. A private conversation the caller cannot see answers
// NOT_FOUND, never FORBIDDEN, which would confirm it exists (NFR-2).

type Db = Prisma.TransactionClient;

// read: a participant, or any member of the workspace for a public channel.
// post: a participant of a conversation that is not archived.
export type ConversationAccessMode = "read" | "post";

export type AccessibleConversation = {
  id: string;
  workspaceId: string;
  kind: ConversationKind;
  name: string | null;
  isGeneral: boolean;
  archivedAt: Date | null;
  createdById: string | null;
  memberCount: number;
  // The caller's workspace role and conversation membership.
  role: WorkspaceRole;
  participant: boolean;
  membership: { lastReadAt: Date; notifyLevel: ConversationNotifyLevel | null; hiddenAt: Date | null } | null;
};

export const CONVERSATION_NOT_FOUND = "Conversation not found.";
export const CHANNEL_ARCHIVED = "This channel is archived.";
export const JOIN_TO_POST = "Join the channel to post.";

export async function requireConversation(
  db: Db,
  userId: string,
  conversationId: string,
  mode: ConversationAccessMode,
  // guests: this caller answers guests too (H7 FR-20). Left out, a guest is
  // refused like a non-member, so a new caller is closed until it says so.
  options: { workspaceId?: string; guests?: boolean } = {},
): Promise<AccessibleConversation> {
  const row = await db.conversation.findUnique({
    where: { id: conversationId },
    select: {
      id: true, workspaceId: true, kind: true, name: true, isGeneral: true, archivedAt: true, createdById: true, memberCount: true,
      members: { where: { userId }, select: { lastReadAt: true, notifyLevel: true, hiddenAt: true } },
      // membership: guest-aware (a guest needs a grant, checked below)
      workspace: { select: { members: { where: accessMemberWhere(userId), select: { role: true } } } },
    },
  });
  if (!row || (options.workspaceId && row.workspaceId !== options.workspaceId)) throw new AppError("NOT_FOUND", CONVERSATION_NOT_FOUND);
  const role = row.workspace.members[0]?.role; // membership: guest-aware
  if (!role) throw new AppError("NOT_FOUND", CONVERSATION_NOT_FOUND);
  // A guest takes part only through a channel grant; the public-channel read
  // path is closed to them (H7 FR-20).
  if (role === "GUEST" && !(options.guests && row.members[0] && await guestConversationAccess(db, userId, row.id))) throw new AppError("NOT_FOUND", CONVERSATION_NOT_FOUND);
  const membership = row.members[0] ?? null;
  // Managers have no read bypass (PRD decision).
  if (!membership && row.kind !== "PUBLIC_CHANNEL") throw new AppError("NOT_FOUND", CONVERSATION_NOT_FOUND);
  if (mode === "post") {
    if (!membership) throw new AppError("FORBIDDEN", JOIN_TO_POST);
    if (row.archivedAt) throw new AppError("FORBIDDEN", CHANNEL_ARCHIVED);
  }
  return {
    id: row.id,
    workspaceId: row.workspaceId,
    kind: row.kind,
    name: row.name,
    isGeneral: row.isGeneral,
    archivedAt: row.archivedAt,
    createdById: row.createdById,
    memberCount: row.memberCount,
    role,
    participant: Boolean(membership),
    membership,
  };
}

// Whether the caller may read it, without throwing (record pages, search).
export async function canReadConversation(db: Db, userId: string, conversationId: string, options: { guests?: boolean } = {}): Promise<boolean> {
  try {
    await requireConversation(db, userId, conversationId, "read", options);
    return true;
  } catch (error) {
    if (error instanceof AppError && error.code === "NOT_FOUND") return false;
    throw error;
  }
}

export async function isParticipant(db: Db, conversationId: string, userId: string): Promise<boolean> {
  const row = await db.conversationMember.findUnique({ where: { conversationId_userId: { conversationId, userId } }, select: { userId: true } });
  return Boolean(row);
}

export async function participantIds(db: Db, conversationId: string): Promise<string[]> {
  const rows = await db.conversationMember.findMany({ where: { conversationId }, select: { userId: true }, orderBy: { userId: "asc" } });
  return rows.map((row) => row.userId);
}

// Never a guest, even one who created the channel while a member (H7 FR-24).
// A channel steward: the creator or a manager (FRD Permissions). Managers act
// on private channels only as participants, which requireConversation ensures.
export function isChannelSteward(conversation: Pick<AccessibleConversation, "createdById" | "role">, userId: string): boolean {
  if (conversation.role === "GUEST") return false;
  return conversation.createdById === userId || conversation.role === "OWNER" || conversation.role === "ADMIN";
}

// Private, direct and group conversations: their notices and events never
// reach the workspace (FR-64, FR-66).
export function isPrivateConversation(kind: ConversationKind): boolean {
  return kind !== "PUBLIC_CHANNEL";
}
