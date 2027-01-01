import type {
  ConversationPerson,
  DirectCandidatesInput,
  DirectOpenResult,
  LeaveGroupInput,
  OpenDirectInput,
} from "@repo/validators/conversation";
import type { MessageItem, SendFirstDirectInput } from "@repo/validators/message";
import { Prisma } from "../../app/generated/prisma/client";

import { dmKey, directKindFor, directParticipants, encodeDraftKey } from "../../lib/realtime/codecs";
import { prisma } from "../db/prisma";
import { AppError } from "../errors/app-error";
import { emitConversation, emitToUsers } from "../realtime/audience";
import { activityActorLabel } from "./activity.service";
import { requireConversation } from "./conversation.access";
import type { Tx } from "./decision-record";
import { messageService } from "./message.service";
import { requireWorkspaceAction } from "./workspace.access";
import { WORKSPACE_ACTIONS } from "./workspace.permissions";
import { fullMemberWhere } from "../enterprise/membership";

// Direct and group messages (real time FRD, F4, FR-11 to FR-15; TDD, APIs).
// One conversation per set of people in a workspace, keyed by the sorted
// participant ids (Conversation.dmKey, unique per workspace): two people make
// a DIRECT conversation, three to nine a GROUP, and only yourself a DIRECT
// conversation with one participant ("message yourself").
//
// A conversation is created only with its first message (F4): direct.open
// answers an existing conversation or a draft key, and direct.sendFirst creates
// the conversation and sends through messageService.send. Two people sending
// first messages at once meet on the unique dmKey: the loser opens the
// winner's conversation and its message lands there.
//
// Direct and group messages are private: their notices go to participants'
// own channels (emitConversation, s: "p") and they write no activity events
// (TDD, Security and privacy).

const PERSON_NOT_IN_WORKSPACE = "Someone you chose isn't in this workspace.";
export const ONLY_GROUPS_CAN_BE_LEFT = "Only group messages can be left. Close the conversation instead.";
// The read point of a participant who has seen nothing yet.
const NEVER_READ = new Date(0);
// Matching members the New message picker shows at once.
export const CANDIDATES_TAKE = 50;

const personSelect = { id: true, name: true, username: true, avatarKey: true } as const;
type PersonRow = { id: string; name: string | null; username: string; avatarKey: string | null };

function person(user: PersonRow): ConversationPerson {
  return { id: user.id, label: activityActorLabel(user), username: user.username, avatarKey: user.avatarKey };
}

function isUniqueViolation(error: unknown) {
  return error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002";
}

// The other people (you removed, each once), checked to be members of the
// workspace, with their names in the order given.
async function otherPeople(workspaceId: string, userId: string, userIds: string[]): Promise<PersonRow[]> {
  const others = [...new Set(userIds)].filter((id) => id !== userId);
  if (!others.length) return [];
  const rows = await prisma.workspaceMember.findMany({
    where: { ...fullMemberWhere(workspaceId), userId: { in: others } },
    select: { user: { select: personSelect } },
  });
  if (rows.length !== others.length) throw new AppError("NOT_FOUND", PERSON_NOT_IN_WORKSPACE);
  const byId = new Map(rows.map((row) => [row.user.id, row.user]));
  return others.map((id) => byId.get(id)!);
}

async function findByKey(db: Tx, workspaceId: string, key: string) {
  return db.conversation.findUnique({
    where: { workspaceId_dmKey: { workspaceId, dmKey: key } },
    select: { id: true, workspaceId: true, kind: true },
  });
}

export const directService = {
  // People → their conversation, or a draft key the first send creates it from
  // (F4, FR-11 to FR-13, FR-15). Opening a conversation you closed brings it
  // back to your sidebar.
  async open(userId: string, input: OpenDirectInput, requestId: string): Promise<DirectOpenResult> {
    await requireWorkspaceAction(input.workspaceId, userId, WORKSPACE_ACTIONS.READ, requestId);
    const others = await otherPeople(input.workspaceId, userId, input.userIds);
    const participants = directParticipants(userId, others.map((other) => other.id));
    const existing = await findByKey(prisma, input.workspaceId, dmKey(participants));
    if (!existing) return { conversationId: null, draftKey: encodeDraftKey(others.map((other) => other.id)), participants: others.map(person) };
    const { count } = await prisma.conversationMember.updateMany({
      where: { conversationId: existing.id, userId, hiddenAt: { not: null } },
      data: { hiddenAt: null },
    });
    // Personal: only the caller's sidebar changes.
    if (count) emitToUsers(existing, { k: "conversation.changed", by: userId }, [userId]);
    return { conversationId: existing.id, draftKey: null };
  },

  // Creates the conversation with its first message (FR-11 to FR-13). When it
  // exists already (opened elsewhere, or created by the other person a moment
  // ago), the message goes there. A retry with the same nonce sends once.
  async sendFirst(userId: string, input: SendFirstDirectInput, requestId: string): Promise<{ conversationId: string; message: MessageItem }> {
    await requireWorkspaceAction(input.workspaceId, userId, WORKSPACE_ACTIONS.READ, requestId);
    const others = await otherPeople(input.workspaceId, userId, input.userIds);
    const participants = directParticipants(userId, others.map((other) => other.id));
    const key = dmKey(participants);

    let conversation = await findByKey(prisma, input.workspaceId, key);
    let created = false;
    if (!conversation) {
      try {
        const author = await prisma.user.findUniqueOrThrow({ where: { id: userId }, select: personSelect });
        conversation = await prisma.$transaction(async (tx) => {
          const row = await tx.conversation.create({
            data: {
              workspaceId: input.workspaceId,
              kind: directKindFor(participants),
              dmKey: key,
              memberCount: participants.length,
              createdById: userId,
              createdByLabel: activityActorLabel(author),
            },
            select: { id: true, workspaceId: true, kind: true },
          });
          // Nothing came before the first message, so read points start at
          // the epoch: the first message is unread for the others whatever the
          // app server's and the database's clocks say (the send moves the
          // sender's read point to it).
          await tx.conversationMember.createMany({
            data: participants.map((id) => ({ conversationId: row.id, workspaceId: input.workspaceId, userId: id, lastReadAt: NEVER_READ })),
          });
          return row;
        });
        created = true;
      } catch (error) {
        if (!isUniqueViolation(error)) throw error;
        conversation = await findByKey(prisma, input.workspaceId, key);
        if (!conversation) throw error;
      }
    }

    let message: MessageItem;
    try {
      message = await messageService.send(userId, {
        workspaceId: input.workspaceId,
        conversationId: conversation.id,
        body: input.body,
        kind: "USER",
        attachmentIds: input.attachmentIds,
        clientNonce: input.clientNonce,
      });
    } catch (error) {
      // No empty conversations (F4): take back the one made for this send,
      // unless someone else's first message reached it in the meantime.
      if (created) await prisma.conversation.deleteMany({ where: { id: conversation.id, messages: { none: {} } } }).catch(() => undefined);
      throw error;
    }
    // A new conversation appears in every participant's sidebar.
    if (created) await emitConversation({ ...conversation, participantIds: participants }, { k: "conversation.changed", by: userId });
    return { conversationId: conversation.id, message };
  },

  // The New message picker (F4, FR-15): members of the workspace matching the
  // query, yourself first (message yourself, FR-13), then by name.
  async candidates(userId: string, input: DirectCandidatesInput, requestId: string): Promise<Array<ConversationPerson & { self: boolean }>> {
    await requireWorkspaceAction(input.workspaceId, userId, WORKSPACE_ACTIONS.READ, requestId);
    const query = input.query?.trim().replace(/^@/, "");
    const rows = await prisma.workspaceMember.findMany({
      where: {
        ...fullMemberWhere(input.workspaceId),
        ...(query ? {
          user: {
            OR: [
              { username: { contains: query, mode: "insensitive" as const } },
              { name: { contains: query, mode: "insensitive" as const } },
            ],
          },
        } : {}),
      },
      orderBy: [{ user: { name: "asc" } }, { user: { username: "asc" } }],
      take: CANDIDATES_TAKE + 1,
      select: { user: { select: personSelect } },
    });
    const people = rows.map(({ user }) => ({ ...person(user), self: user.id === userId }));
    people.sort((a, b) => Number(b.self) - Number(a.self) || a.label.localeCompare(b.label, "en", { sensitivity: "base" }));
    return people.slice(0, CANDIDATES_TAKE);
  },

  // Leave a group message (FR-12): "Ada left." for the others, and the group
  // stops being the conversation for the old set of people. It keeps the
  // remaining set's key when that set has no conversation yet and is still a
  // group; otherwise it is detached, so a new message to those people starts
  // a new conversation. Direct messages and yourself are closed, not left.
  async leave(userId: string, input: LeaveGroupInput, requestId: string): Promise<{ left: true }> {
    await requireWorkspaceAction(input.workspaceId, userId, WORKSPACE_ACTIONS.READ, requestId);
    const result = await prisma.$transaction(async (tx) => {
      // Held through commit, so two people leaving at once settle the key in turn.
      await tx.$queryRaw`SELECT "id" FROM "Conversation" WHERE "id" = ${input.conversationId} FOR UPDATE`;
      const conversation = await requireConversation(tx, userId, input.conversationId, "read", { workspaceId: input.workspaceId });
      if (conversation.kind !== "GROUP") throw new AppError("BAD_REQUEST", ONLY_GROUPS_CAN_BE_LEFT);
      await tx.conversationMember.delete({ where: { conversationId_userId: { conversationId: conversation.id, userId } } });
      const remaining = (await tx.conversationMember.findMany({ where: { conversationId: conversation.id }, select: { userId: true } })).map((row) => row.userId);
      const remainingKey = dmKey(remaining);
      const keyTaken = remaining.length >= 3 ? Boolean(await findByKey(tx, conversation.workspaceId, remainingKey)) : true;
      await tx.conversation.update({
        where: { id: conversation.id },
        data: { memberCount: remaining.length, dmKey: keyTaken ? `left:${conversation.id}` : remainingKey },
      });
      if (remaining.length) {
        const leaver = await tx.user.findUniqueOrThrow({ where: { id: userId }, select: personSelect });
        await messageService.postSystem(tx, conversation, { userId, label: activityActorLabel(leaver) }, { action: "left" });
      }
      return { conversation, remaining };
    });
    const notice = { k: "conversation.changed" as const, by: userId };
    await emitConversation({ ...result.conversation, participantIds: result.remaining }, notice);
    // The leaver's sidebar drops it too.
    emitToUsers(result.conversation, notice, [userId]);
    return { left: true };
  },
};
