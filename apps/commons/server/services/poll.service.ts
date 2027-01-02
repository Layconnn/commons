import type {
  CreatePollInput,
  PollConvertDraft,
  PollRefInput,
  PollView,
  VotePollInput,
} from "@repo/validators/poll";
import { POLL_CLOSES_MAX_MS, POLL_CLOSES_MIN_MS } from "@repo/validators/poll";
import { Prisma, type ConversationKind, type WorkspaceRole } from "../../app/generated/prisma/client";

import { decisionQuestion, pollConvertText, tallyPoll } from "../../lib/poll/results";
import { redis, redisCache } from "../cache/redis";
import { prisma } from "../db/prisma";
import { AppError } from "../errors/app-error";
import { guestDecisionAccess } from "../guests/guest-access";
import { emitLive } from "../live/publish";
import { emitConversation } from "../realtime/audience";
import { arm } from "../realtime/qstash";
import { activityActorLabel, recordActivity, type ActivitySummary } from "./activity.service";
import { invalidateCommentCaches, validateParentComment } from "./comment.service";
import { CHANNEL_ARCHIVED, isPrivateConversation, requireConversation } from "./conversation.access";
import type { Tx } from "./decision-record";
import { followOnParticipation } from "./follow.service";
import { notificationService } from "./notification.service";
import { canPerformWorkspaceAction, WORKSPACE_ACTIONS } from "./workspace.permissions";
import { fullMemberWhere } from "../enterprise/membership";

// Polls (real time TDD, APIs; FRD F10, FR-35 to FR-40). A poll is posted as a
// message (kind POLL) in a conversation, or as a reply in a discussion whose
// text is the question. Access follows its place: requireConversation for a
// conversation (a private one answers NOT_FOUND to anyone outside it), workspace
// membership for a discussion. Events go to the activity log only outside
// private conversations (FR-64); private polls notify their participants'
// own channels through emitConversation (FR-66, NFR-2).

type Db = Prisma.TransactionClient;
type RequestContext = { requestId: string };
type PollConversation = { id: string; workspaceId: string; kind: ConversationKind; name: string | null };

const POLL_NOT_FOUND = "Poll not found.";
const POLL_IS_CLOSED = "This poll is closed.";
// A closing time a little early still counts: the dialog's "5 minutes" is
// measured before the request travels.
const CLOSES_SLACK_MS = 60 * 1000;
// The due runner claims items due within 5 seconds (TDD, Background work).
const DUE_SLACK_MS = 5 * 1000;
const CREATE_IDEMPOTENCY_TTL_SECONDS = 60 * 60;

const pollSelect = {
  id: true,
  workspaceId: true,
  conversationId: true,
  messageId: true,
  discussionId: true,
  commentId: true,
  question: true,
  multiple: true,
  anonymous: true,
  closesAt: true,
  closedAt: true,
  closedByLabel: true,
  createdById: true,
  createdByLabel: true,
  options: { select: { id: true, position: true, label: true }, orderBy: { position: "asc" } },
  votes: { select: { optionId: true, userId: true } },
  convertedTo: { select: { id: true, question: true, deletedAt: true } },
  conversation: { select: { id: true, workspaceId: true, kind: true, name: true } },
} satisfies Prisma.PollSelect;

type PollRow = Prisma.PollGetPayload<{ select: typeof pollSelect }>;

// Who is asking, and what they may do where the poll lives.
type PollAccess = {
  role: WorkspaceRole;
  // Vote: a participant of a conversation that is not archived, or a member
  // who may reply in the discussion (FRD Permissions).
  canPost: boolean;
};

const isManager = (role: WorkspaceRole) => role === "OWNER" || role === "ADMIN";

function notFound(): never {
  throw new AppError("NOT_FOUND", POLL_NOT_FOUND);
}

function logEnqueueFailure(pollId: string, error: unknown) {
  console.error(JSON.stringify({ level: "ERROR", event: "notification.enqueue.failed", area: "poll", pollId, error: String(error), timestamp: new Date().toISOString() }));
}

async function loadPoll(db: Db, workspaceId: string, pollId: string): Promise<PollRow> {
  const poll = await db.poll.findUnique({ where: { id: pollId }, select: pollSelect });
  if (!poll || poll.workspaceId !== workspaceId) notFound();
  return poll;
}

// guests: a guest sees a poll in a channel shared with them; voting, closing
// and converting stay with members (H7 FR-20).
async function accessFor(db: Db, userId: string, poll: Pick<PollRow, "workspaceId" | "conversationId">, options: { guests?: boolean } = {}): Promise<PollAccess> {
  if (poll.conversationId) {
    try {
      const conversation = await requireConversation(db, userId, poll.conversationId, "read", { workspaceId: poll.workspaceId, guests: options.guests });
      return { role: conversation.role, canPost: conversation.role !== "GUEST" && conversation.participant && !conversation.archivedAt };
    } catch (error) {
      if (error instanceof AppError && error.code === "NOT_FOUND") notFound();
      throw error;
    }
  }
  const membership = await db.workspaceMember.findFirst({
    where: fullMemberWhere(poll.workspaceId, userId),
    select: { role: true },
  });
  if (!membership) notFound();
  return { role: membership.role, canPost: canPerformWorkspaceAction(membership.role, WORKSPACE_ACTIONS.CREATE_COMMENT) };
}

function requireSteward(poll: Pick<PollRow, "createdById">, userId: string, access: PollAccess, action: "close" | "convert") {
  if (poll.createdById !== userId && !isManager(access.role)) {
    throw new AppError("FORBIDDEN", `Only the poll's creator or a workspace manager can ${action} it.`);
  }
}

function isOpen(poll: Pick<PollRow, "closedAt" | "closesAt">, now = new Date()): boolean {
  return !poll.closedAt && !(poll.closesAt && poll.closesAt.getTime() <= now.getTime());
}

async function toView(db: Db, poll: PollRow, userId: string, access: PollAccess): Promise<PollView> {
  // Anonymous polls never load who voted, so no path can return it (FR-37).
  const voterIds = poll.anonymous ? [] : [...new Set(poll.votes.flatMap((vote) => (vote.userId ? [vote.userId] : [])))];
  const users = voterIds.length
    ? await db.user.findMany({ where: { id: { in: voterIds } }, select: { id: true, name: true, username: true } })
    : [];
  const labels = new Map(users.map((user) => [user.id, activityActorLabel(user)]));
  const { voterCount, options } = tallyPoll({ options: poll.options, votes: poll.votes, viewerId: userId, anonymous: poll.anonymous, labels });
  const open = isOpen(poll);
  const guest = access.role === "GUEST";
  const steward = !guest && (poll.createdById === userId || isManager(access.role));
  const converted = poll.convertedTo && !poll.convertedTo.deletedAt && (!guest || await guestDecisionAccess(db, userId, poll.convertedTo.id)) ? poll.convertedTo : null;
  return {
    id: poll.id,
    workspaceId: poll.workspaceId,
    conversationId: poll.conversationId,
    messageId: poll.messageId,
    discussionId: poll.discussionId,
    commentId: poll.commentId,
    question: poll.question,
    multiple: poll.multiple,
    anonymous: poll.anonymous,
    closesAt: poll.closesAt,
    // A poll past its closing time reads as closed before the runner reaches it.
    closedAt: poll.closedAt ?? (open ? null : poll.closesAt),
    closedByLabel: poll.closedByLabel,
    createdById: poll.createdById,
    createdByLabel: poll.createdByLabel,
    voterCount,
    options,
    convertedTo: converted ? { id: converted.id, question: converted.question } : null,
    can: {
      vote: open && access.canPost,
      close: open && steward,
      // A poll converts once (FR-39); a deleted decision does not free it.
      convert: steward && !poll.convertedTo,
    },
  };
}

// Where a poll's change notice goes when the activity log does not carry it
// (votes, and anything in a private conversation): the conversation's
// audience, or the workspace for a discussion poll. No discussion id: a vote
// changes the card (poll.get), not the thread's replies.
async function emitPollChanged(db: Db, poll: { id: string; workspaceId: string; conversation: PollConversation | null }, by: string | undefined) {
  if (poll.conversation) {
    await emitConversation(poll.conversation, { k: "poll.changed", p: poll.id, ...(by ? { by } : {}) }, db);
    return;
  }
  emitLive({ k: "poll.changed", w: poll.workspaceId, p: poll.id, ...(by ? { by } : {}) });
}

function isPublicPoll(poll: { conversation: { kind: ConversationKind } | null }): boolean {
  return !poll.conversation || !isPrivateConversation(poll.conversation.kind);
}

// The place a poll's events name: a public channel or a discussion (FR-64).
// Never the question or any message text.
function eventSummary(poll: { conversation: { id: string; name: string | null } | null; discussionId: string | null }): ActivitySummary {
  return poll.conversation
    ? { conversationId: poll.conversation.id, channel: poll.conversation.name }
    : poll.discussionId ? { discussionId: poll.discussionId } : {};
}

function checkClosesAt(closesAt: Date | undefined, now: Date): Date | null {
  if (!closesAt) return null;
  const ahead = closesAt.getTime() - now.getTime();
  if (ahead < POLL_CLOSES_MIN_MS - CLOSES_SLACK_MS) throw new AppError("BAD_REQUEST", "Choose a closing time at least 5 minutes from now.");
  if (ahead > POLL_CLOSES_MAX_MS) throw new AppError("BAD_REQUEST", "Choose a closing time within 30 days.");
  return closesAt;
}

function isUniqueViolation(error: unknown): boolean {
  return error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002";
}

// Arms the closing time in QStash (TDD, Background work); a refusal leaves
// armedFor null and the 5-minute sweep closes the poll instead.
async function armClosing(pollId: string, closesAt: Date | null) {
  if (!closesAt) return;
  if (await arm("poll", pollId, closesAt)) {
    await prisma.poll.updateMany({ where: { id: pollId, closesAt }, data: { armedFor: closesAt } });
  }
}

export const pollService = {
  // F10 steps 1 and 2, FR-35, FR-40: posts the poll as a message or a reply.
  async create(userId: string, input: CreatePollInput, context: RequestContext): Promise<PollView> {
    const closesAt = checkClosesAt(input.closesAt, new Date());
    // A retry of the same create (the client's nonce) returns the first poll.
    const resultKey = `idempotency:poll:create:result:${userId}:${input.clientNonce}`;
    const lockKey = `idempotency:poll:create:lock:${userId}:${input.clientNonce}`;
    const replay = await redisCache.getJSON<{ pollId: string }>(resultKey);
    if (replay) return pollService.get(userId, { workspaceId: input.workspaceId, pollId: replay.pollId });
    if (!(await redis.set(lockKey, "1", "EX", 30, "NX"))) throw new AppError("CONFLICT", "This poll is already being posted.");
    try {
      const pollId = input.conversationId
        ? await createInConversation(userId, input, input.conversationId, closesAt, context)
        : await createInDiscussion(userId, input, closesAt, context);
      await redisCache.setJSON(resultKey, { pollId }, CREATE_IDEMPOTENCY_TTL_SECONDS);
      await armClosing(pollId, closesAt);
      return pollService.get(userId, { workspaceId: input.workspaceId, pollId });
    } finally {
      await redis.del(lockKey);
    }
  },

  // FR-37: results for everyone who can see the poll; voters only when it is
  // not anonymous. A poll past its closing time is closed here if the due
  // runner has not reached it yet, so it reads closed on time (FR-38).
  async get(userId: string, input: PollRefInput): Promise<PollView> {
    let poll = await loadPoll(prisma, input.workspaceId, input.pollId);
    const access = await accessFor(prisma, userId, poll, { guests: true });
    if (!poll.closedAt && poll.closesAt && poll.closesAt.getTime() <= Date.now()) {
      await prisma.$transaction((tx) => pollService.closeDue(tx, input.pollId, new Date()));
      poll = await loadPoll(prisma, input.workspaceId, input.pollId);
    }
    return toView(prisma, poll, userId, access);
  },

  // FR-36: the voter's full set of choices; an empty set removes their vote.
  // The poll row is locked so a vote and a close never cross (NFR-6).
  async vote(userId: string, input: VotePollInput): Promise<PollView> {
    return prisma.$transaction(async (tx) => {
      const poll = await loadPoll(tx, input.workspaceId, input.pollId);
      const access = await accessFor(tx, userId, poll);
      if (!access.canPost) {
        throw new AppError("FORBIDDEN", poll.conversationId ? "Join the conversation to vote." : "You can't vote in this workspace.");
      }
      await tx.$queryRaw`SELECT "id" FROM "Poll" WHERE "id" = ${poll.id} FOR UPDATE`;
      const current = await tx.poll.findUniqueOrThrow({ where: { id: poll.id }, select: { closedAt: true, closesAt: true } });
      if (!isOpen(current)) throw new AppError("CONFLICT", POLL_IS_CLOSED);
      const optionIds = new Set(poll.options.map((option) => option.id));
      if (input.optionIds.some((optionId) => !optionIds.has(optionId))) throw new AppError("BAD_REQUEST", "Choose from the poll's options.");
      if (!poll.multiple && input.optionIds.length > 1) throw new AppError("BAD_REQUEST", "Choose one option.");
      await tx.pollVote.deleteMany({ where: { pollId: poll.id, userId, optionId: { notIn: input.optionIds } } });
      if (input.optionIds.length) {
        await tx.pollVote.createMany({ data: input.optionIds.map((optionId) => ({ pollId: poll.id, optionId, userId })), skipDuplicates: true });
      }
      await emitPollChanged(tx, poll, userId);
      return toView(tx, await loadPoll(tx, input.workspaceId, input.pollId), userId, access);
    });
  },

  // FR-38: the creator or a manager closes an open poll, once.
  async close(userId: string, input: PollRefInput): Promise<PollView> {
    return prisma.$transaction(async (tx) => {
      const poll = await loadPoll(tx, input.workspaceId, input.pollId);
      const access = await accessFor(tx, userId, poll);
      requireSteward(poll, userId, access, "close");
      const user = await tx.user.findUniqueOrThrow({ where: { id: userId }, select: { name: true, username: true } });
      const label = activityActorLabel(user);
      const { count } = await tx.poll.updateMany({ where: { id: poll.id, closedAt: null }, data: { closedAt: new Date(), closedById: userId, closedByLabel: label } });
      if (!count) throw new AppError("CONFLICT", "This poll is already closed.");
      if (isPublicPoll(poll)) {
        await recordActivity(tx, {
          workspaceId: poll.workspaceId, actorUserId: userId, actorLabel: label,
          kind: "POLL_CLOSED", subjectType: "POLL", subjectId: poll.id, summary: eventSummary(poll),
        });
      } else {
        await emitPollChanged(tx, poll, userId);
      }
      return toView(tx, await loadPoll(tx, input.workspaceId, input.pollId), userId, access);
    });
  },

  // FR-39: the decision form's prefill. Only someone who may convert gets it.
  async convertDraft(userId: string, input: PollRefInput): Promise<PollConvertDraft> {
    const poll = await loadPoll(prisma, input.workspaceId, input.pollId);
    const access = await accessFor(prisma, userId, poll);
    requireSteward(poll, userId, access, "convert");
    if (poll.convertedTo) throw new AppError("CONFLICT", "This poll was already converted to a decision.");
    const { options } = tallyPoll({ options: poll.options, votes: poll.votes, viewerId: userId, anonymous: true, labels: new Map() });
    return { pollId: poll.id, question: decisionQuestion(poll.question), ...pollConvertText(options) };
  },

  // Closes a poll whose closing time has passed, once (NFR-6): writes
  // POLL_CLOSED (outside private conversations) and notifies the creator.
  // Returns whether this call closed it. Called by the due runner (row 7) and
  // by get() when a poll is read after its time.
  async closeDue(tx: Tx, pollId: string, now: Date): Promise<boolean> {
    const poll = await tx.poll.findUnique({
      where: { id: pollId },
      select: {
        id: true, workspaceId: true, question: true, closesAt: true, closedAt: true, createdById: true, createdByLabel: true,
        conversationId: true, messageId: true, discussionId: true, commentId: true,
        conversation: { select: { id: true, workspaceId: true, kind: true, name: true } },
      },
    });
    if (!poll || poll.closedAt || !poll.closesAt || poll.closesAt.getTime() > now.getTime() + DUE_SLACK_MS) return false;
    // The conditional update is the claim: a second caller finds it closed.
    const { count } = await tx.poll.updateMany({ where: { id: poll.id, closedAt: null }, data: { closedAt: poll.closesAt < now ? poll.closesAt : now } });
    if (!count) return false;
    if (isPublicPoll(poll) && poll.createdById) {
      await recordActivity(tx, {
        workspaceId: poll.workspaceId, actorUserId: poll.createdById, actorLabel: poll.createdByLabel,
        kind: "POLL_CLOSED", subjectType: "POLL", subjectId: poll.id, summary: { ...eventSummary(poll), byTime: true },
      });
    } else {
      await emitPollChanged(tx, poll, undefined);
    }
    if (poll.createdById) {
      try {
        // One per poll (its dedupe key): a repeated run never notifies twice.
        await notificationService.enqueueDirect({
          actorUserId: poll.createdById,
          workspaceId: poll.workspaceId,
          type: "POLL_CLOSED",
          recipientUserIds: [poll.createdById],
          message: `Your poll closed: ${poll.question.slice(0, 200)}`,
          dedupeKey: `poll-closed:${poll.id}`,
          conversationId: poll.conversationId,
          messageId: poll.messageId,
          discussionId: poll.discussionId,
          commentId: poll.commentId,
          metadata: { pollId: poll.id },
        });
      } catch (error) {
        logEnqueueFailure(poll.id, error);
      }
    }
    return true;
  },
};

// A poll card in a conversation: one POLL message and its poll in one
// transaction, then message.created to the conversation's audience.
async function createInConversation(userId: string, input: CreatePollInput, conversationId: string, closesAt: Date | null, context: RequestContext): Promise<string> {
  let created: { pollId: string; messageId: string };
  try {
    created = await prisma.$transaction(async (tx) => {
      const conversation = await requireConversation(tx, userId, conversationId, "post", { workspaceId: input.workspaceId }).catch((error: unknown) => {
        if (error instanceof AppError && error.code === "FORBIDDEN" && error.message !== CHANNEL_ARCHIVED) {
          throw new AppError("FORBIDDEN", "Join the conversation to post a poll.");
        }
        throw error;
      });
      const user = await tx.user.findUniqueOrThrow({ where: { id: userId }, select: { name: true, username: true } });
      const label = activityActorLabel(user);
      const message = await tx.message.create({
        data: {
          workspaceId: input.workspaceId, conversationId, authorId: userId, authorLabel: label,
          kind: "POLL", body: input.question, clientNonce: input.clientNonce,
        },
        select: { id: true, createdAt: true },
      });
      const poll = await tx.poll.create({
        data: {
          workspaceId: input.workspaceId, conversationId, messageId: message.id, question: input.question,
          multiple: input.multiple, anonymous: input.anonymous, closesAt, createdById: userId, createdByLabel: label,
          options: { create: input.options.map((option, position) => ({ position, label: option })) },
        },
        select: { id: true },
      });
      // As any send (TDD, Performance): the conversation moves up, the sender
      // has read it, and anyone who closed it sees it again.
      await tx.conversation.update({ where: { id: conversationId }, data: { lastMessageAt: message.createdAt } });
      await tx.conversationMember.update({ where: { conversationId_userId: { conversationId, userId } }, data: { lastReadAt: message.createdAt } });
      await tx.conversationMember.updateMany({ where: { conversationId, hiddenAt: { not: null } }, data: { hiddenAt: null } });
      const target: PollConversation = { id: conversation.id, workspaceId: conversation.workspaceId, kind: conversation.kind, name: conversation.name };
      if (!isPrivateConversation(conversation.kind)) {
        await recordActivity(tx, {
          workspaceId: input.workspaceId, actorUserId: userId, actorLabel: label,
          kind: "POLL_CREATED", subjectType: "POLL", subjectId: poll.id, summary: eventSummary({ conversation: target, discussionId: null }),
        });
      }
      await emitConversation(target, { k: "message.created", c: message.id, by: userId }, tx);
      return { pollId: poll.id, messageId: message.id };
    });
  } catch (error) {
    // The same nonce from a retry that raced the first request.
    if (isUniqueViolation(error)) {
      const existing = await prisma.message.findFirst({ where: { authorId: userId, clientNonce: input.clientNonce }, select: { poll: { select: { id: true } } } });
      if (existing?.poll) return existing.poll.id;
    }
    throw error;
  }
  try {
    await notificationService.enqueueMessageCreated({
      requestId: context.requestId, actorUserId: userId, workspaceId: input.workspaceId,
      conversationId, messageId: created.messageId,
    });
  } catch (error) {
    logEnqueueFailure(created.pollId, error);
  }
  return created.pollId;
}

// A poll reply in a discussion (FR-40): the reply's text is the question.
async function createInDiscussion(userId: string, input: CreatePollInput, closesAt: Date | null, context: RequestContext): Promise<string> {
  const discussionId = input.discussionId!;
  const discussion = await prisma.discussion.findUnique({ where: { id: discussionId }, select: { workspaceId: true } });
  const membership = discussion?.workspaceId === input.workspaceId
    ? await prisma.workspaceMember.findFirst({ where: fullMemberWhere(input.workspaceId, userId), select: { role: true } })
    : null;
  if (!membership) throw new AppError("NOT_FOUND", "Discussion not found.");
  if (!canPerformWorkspaceAction(membership.role, WORKSPACE_ACTIONS.CREATE_COMMENT)) throw new AppError("FORBIDDEN", "Insufficient permissions for this action.");
  const depth = input.parentCommentId ? await validateParentComment(discussionId, input.parentCommentId) : 0;

  const created = await prisma.$transaction(async (tx) => {
    const user = await tx.user.findUniqueOrThrow({ where: { id: userId }, select: { name: true, username: true } });
    const label = activityActorLabel(user);
    const comment = await tx.comment.create({
      data: { discussionId, workspaceId: input.workspaceId, authorId: userId, parentCommentId: input.parentCommentId, depth, body: input.question },
      select: { id: true, parentCommentId: true },
    });
    const poll = await tx.poll.create({
      data: {
        workspaceId: input.workspaceId, discussionId, commentId: comment.id, question: input.question,
        multiple: input.multiple, anonymous: input.anonymous, closesAt, createdById: userId, createdByLabel: label,
        options: { create: input.options.map((option, position) => ({ position, label: option })) },
      },
      select: { id: true },
    });
    await followOnParticipation(tx, { workspaceId: input.workspaceId, discussionId, userId });
    // One event for the action: the poll. Its notice names the discussion, so
    // the thread refreshes for everyone viewing it (FR-40).
    await recordActivity(tx, {
      workspaceId: input.workspaceId, actorUserId: userId, actorLabel: label,
      kind: "POLL_CREATED", subjectType: "POLL", subjectId: poll.id, summary: { discussionId },
    });
    return { pollId: poll.id, comment };
  });

  await invalidateCommentCaches(discussionId, created.comment.id);
  try {
    await notificationService.enqueueCommentCreated({
      requestId: context.requestId, actorUserId: userId, workspaceId: input.workspaceId, discussionId,
      commentId: created.comment.id, body: input.question, parentCommentId: created.comment.parentCommentId,
    });
  } catch (error) {
    logEnqueueFailure(created.pollId, error);
  }
  return created.pollId;
}
