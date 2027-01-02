import type {
  AnswerQuestionInput,
  ListQuestionsByDiscussionInput,
  MarkQuestionInput,
  OpenQuestionCountInput,
  ReopenQuestionInput,
} from "@repo/validators/question";
import { Prisma, type WorkspaceRole } from "../../app/generated/prisma/client";

import { prisma } from "../db/prisma";
import { AppError } from "../errors/app-error";
import { recordActivity } from "./activity.service";
import { actorLabel, type Tx } from "./decision-record";
import { notificationService } from "./notification.service";
import { canAnswerQuestion, canMarkQuestion, canReopenQuestion } from "./workspace.permissions";
import { fullMemberWhere } from "../enterprise/membership";
import { notHeldSql } from "../two-step/context";

// Open questions (signature depth FRD, F2, FR-4 to FR-8). A question is a
// comment marked by its author or a manager; one CommentQuestion row per
// question keeps comments unchanged (TDD, Alternatives considered). It is
// answered by a reply in the same discussion (here) or by a decision promoted
// from it (decision.service create, FR-6). Every change writes one activity
// event in the same transaction (FR-39, NFR-2), which refreshes the strip,
// the badges and the counts in other tabs (question.changed). Deleting the
// comment or its discussion deletes the question, so it is never counted.

// A discussion's questions and promotions are read together; both are small.
const LIST_LIMIT = 200;
// What the strip and notifications quote from the question's comment.
const EXCERPT_LIMIT = 140;

export function questionExcerpt(body: string, limit = EXCERPT_LIMIT): string {
  const line = body.split("\n").map((part) => part.trim()).find(Boolean) ?? "";
  return line.length > limit ? `${line.slice(0, limit - 1).trimEnd()}…` : line;
}

// Held through commit, so removal and a question change have a clear order.
async function requireMutationMember(tx: Tx, workspaceId: string, userId: string): Promise<WorkspaceRole> {
  const rows = await tx.$queryRaw<Array<{ role: WorkspaceRole }>>`
    SELECT "role" FROM "WorkspaceMember" -- membership: full
    WHERE "workspaceId" = ${workspaceId} AND "userId" = ${userId} AND "role" <> 'GUEST' AND ${notHeldSql(userId, Prisma.sql`"workspaceId"`)}
    FOR SHARE
  `;
  if (!rows[0]) throw new AppError("NOT_FOUND", "Comment not found.");
  return rows[0].role;
}

async function requireMember(workspaceId: string, userId: string): Promise<WorkspaceRole> {
  const member = await prisma.workspaceMember.findFirst({
    where: fullMemberWhere(workspaceId, userId),
    select: { role: true },
  });
  if (!member) throw new AppError("NOT_FOUND", "Discussion not found.");
  return member.role;
}

// Answering and reopening the same question are ordered by its row.
async function lockQuestion(tx: Tx, workspaceId: string, commentId: string) {
  const rows = await tx.$queryRaw<Array<{ id: string }>>`
    SELECT "id" FROM "CommentQuestion"
    WHERE "workspaceId" = ${workspaceId} AND "commentId" = ${commentId}
    FOR UPDATE
  `;
  if (!rows[0]) throw new AppError("NOT_FOUND", "Question not found.");
  const question = await tx.commentQuestion.findUniqueOrThrow({
    where: { id: rows[0].id },
    select: {
      id: true, discussionId: true, commentId: true, askerId: true, answeredAt: true, answerCommentId: true, answerDecisionId: true,
      discussion: { select: { authorId: true, title: true } },
      comment: { select: { body: true } },
    },
  });
  return question;
}

const questionSelect = {
  commentId: true,
  askerId: true,
  createdAt: true,
  answeredAt: true,
  answerCommentId: true,
  answerDecision: { select: { id: true, question: true, deletedAt: true } },
} as const;

type QuestionRow = Prisma.CommentQuestionGetPayload<{ select: typeof questionSelect }>;

// What the thread and the strip show, with what the viewer may do (FR-5, FR-7).
function publicQuestion(row: QuestionRow, viewer: { role: WorkspaceRole; userId: string; discussionAuthorId: string | null }) {
  const answer = !row.answeredAt
    ? null
    : row.answerCommentId
      ? { kind: "comment" as const, commentId: row.answerCommentId }
      : row.answerDecision
        ? { kind: "decision" as const, decision: row.answerDecision.deletedAt ? null : { id: row.answerDecision.id, question: row.answerDecision.question } }
        // The answering reply was deleted (its link is set to null); the question stays answered.
        : { kind: "removed" as const };
  return {
    commentId: row.commentId,
    askerId: row.askerId,
    createdAt: row.createdAt,
    answeredAt: row.answeredAt,
    answer,
    canAnswer: !row.answeredAt && canAnswerQuestion(viewer.role, { askerId: row.askerId, discussionAuthorId: viewer.discussionAuthorId }, viewer.userId),
    canReopen: Boolean(row.answeredAt) && canReopenQuestion(viewer.role, { askerId: row.askerId }, viewer.userId),
  };
}

async function readQuestion(workspaceId: string, commentId: string, userId: string) {
  const [role, row] = await Promise.all([
    requireMember(workspaceId, userId),
    prisma.commentQuestion.findFirst({
      where: { workspaceId, commentId },
      select: { ...questionSelect, discussion: { select: { authorId: true } } },
    }),
  ]);
  if (!row) throw new AppError("NOT_FOUND", "Question not found.");
  return publicQuestion(row, { role, userId, discussionAuthorId: row.discussion.authorId });
}

function isUniqueViolation(error: unknown) {
  return error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002";
}

// The asker hears that their question was answered, unless they answered it
// (FR-5, FR-40). Called after commit; publishing is best effort.
export async function notifyQuestionAnswered(params: {
  actorUserId: string;
  actorLabel: string;
  workspaceId: string;
  discussionId: string;
  commentId: string;
  askerId: string | null;
  discussionTitle: string;
  decision?: { id: string; question: string };
}) {
  if (!params.askerId || params.askerId === params.actorUserId) return;
  await notificationService.enqueueQuestionAnswered({
    actorUserId: params.actorUserId,
    workspaceId: params.workspaceId,
    discussionId: params.discussionId,
    commentId: params.commentId,
    recipientUserId: params.askerId,
    decisionId: params.decision?.id ?? null,
    message: params.decision
      ? `${params.actorLabel} answered your question in “${params.discussionTitle}” with a proposal: “${params.decision.question}”.`
      : `${params.actorLabel} answered your question in “${params.discussionTitle}”.`,
  });
}

export const questionService = {
  // FR-4: the comment's author or a manager. Marking twice is a no-op.
  async mark(userId: string, input: MarkQuestionInput) {
    try {
      await prisma.$transaction(async (tx) => {
        const role = await requireMutationMember(tx, input.workspaceId, userId);
        const comment = await tx.comment.findFirst({
          where: { id: input.commentId, workspaceId: input.workspaceId },
          select: { id: true, authorId: true, discussionId: true, body: true, discussion: { select: { title: true } } },
        });
        if (!comment) throw new AppError("NOT_FOUND", "Comment not found.");
        if (!canMarkQuestion(role, comment.authorId, userId)) {
          throw new AppError("FORBIDDEN", "Only the comment's author or a workspace manager can mark it as a question.");
        }
        const existing = await tx.commentQuestion.findUnique({ where: { commentId: comment.id }, select: { id: true } });
        if (existing) return;
        // The asker is the comment's author, also when a manager marks it.
        await tx.commentQuestion.create({
          data: { workspaceId: input.workspaceId, discussionId: comment.discussionId, commentId: comment.id, askerId: comment.authorId },
        });
        await recordActivity(tx, {
          workspaceId: input.workspaceId,
          actorUserId: userId,
          kind: "QUESTION_ASKED",
          subjectType: "QUESTION",
          subjectId: comment.id,
          summary: { discussionId: comment.discussionId, title: comment.discussion.title, excerpt: questionExcerpt(comment.body) },
        });
      });
    } catch (error) {
      // Marked at the same moment by someone else: it is a question either way.
      if (!isUniqueViolation(error)) throw error;
    }
    return readQuestion(input.workspaceId, input.commentId, userId);
  },

  // FR-5: the asker, the discussion's author or a manager, with a reply in
  // the same discussion. Choosing the same answer again is a no-op.
  async answer(userId: string, input: AnswerQuestionInput) {
    if (input.answerCommentId === input.questionCommentId) throw new AppError("BAD_REQUEST", "A question can't answer itself.");
    const answered = await prisma.$transaction(async (tx) => {
      const role = await requireMutationMember(tx, input.workspaceId, userId);
      const question = await lockQuestion(tx, input.workspaceId, input.questionCommentId);
      if (!canAnswerQuestion(role, { askerId: question.askerId, discussionAuthorId: question.discussion.authorId }, userId)) {
        throw new AppError("FORBIDDEN", "Only the person who asked, the discussion's author or a workspace manager can mark an answer.");
      }
      const reply = await tx.comment.findFirst({
        where: { id: input.answerCommentId, workspaceId: input.workspaceId, discussionId: question.discussionId },
        select: { id: true },
      });
      if (!reply) throw new AppError("BAD_REQUEST", "Choose a reply in the same discussion as the answer.");
      if (question.answeredAt) {
        if (question.answerCommentId === reply.id) return null;
        throw new AppError("CONFLICT", "This question is already answered. Reopen it to choose another answer.");
      }
      await tx.commentQuestion.update({
        where: { id: question.id },
        data: { answeredAt: new Date(), answerCommentId: reply.id, answerDecisionId: null },
      });
      const user = await tx.user.findUniqueOrThrow({ where: { id: userId }, select: { name: true, username: true } });
      await recordActivity(tx, {
        workspaceId: input.workspaceId,
        actorUserId: userId,
        actorLabel: actorLabel(user),
        kind: "QUESTION_ANSWERED",
        subjectType: "QUESTION",
        subjectId: question.commentId,
        summary: { discussionId: question.discussionId, title: question.discussion.title, answerCommentId: reply.id, excerpt: questionExcerpt(question.comment.body) },
      });
      return { ...question, actorLabel: actorLabel(user) };
    });
    if (answered) {
      await notifyQuestionAnswered({
        actorUserId: userId, actorLabel: answered.actorLabel, workspaceId: input.workspaceId, discussionId: answered.discussionId,
        commentId: answered.commentId, askerId: answered.askerId, discussionTitle: answered.discussion.title,
      });
    }
    return readQuestion(input.workspaceId, input.questionCommentId, userId);
  },

  // FR-7: the asker or a manager. Reopening an open question is a no-op.
  async reopen(userId: string, input: ReopenQuestionInput) {
    await prisma.$transaction(async (tx) => {
      const role = await requireMutationMember(tx, input.workspaceId, userId);
      const question = await lockQuestion(tx, input.workspaceId, input.commentId);
      if (!canReopenQuestion(role, { askerId: question.askerId }, userId)) {
        throw new AppError("FORBIDDEN", "Only the person who asked or a workspace manager can reopen this question.");
      }
      if (!question.answeredAt) return;
      await tx.commentQuestion.update({
        where: { id: question.id },
        data: { answeredAt: null, answerCommentId: null, answerDecisionId: null },
      });
      await recordActivity(tx, {
        workspaceId: input.workspaceId,
        actorUserId: userId,
        kind: "QUESTION_REOPENED",
        subjectType: "QUESTION",
        subjectId: question.commentId,
        summary: { discussionId: question.discussionId, title: question.discussion.title, excerpt: questionExcerpt(question.comment.body) },
      });
    });
    return readQuestion(input.workspaceId, input.commentId, userId);
  },

  // The thread's badges and the Open questions strip (FR-1, FR-4 to FR-6):
  // the discussion's questions, oldest first, and the comments promoted to a
  // decision that still exists.
  async listByDiscussion(userId: string, input: ListQuestionsByDiscussionInput) {
    const [role, discussion] = await Promise.all([
      requireMember(input.workspaceId, userId),
      prisma.discussion.findFirst({ where: { id: input.discussionId, workspaceId: input.workspaceId }, select: { authorId: true } }),
    ]);
    if (!discussion) throw new AppError("NOT_FOUND", "Discussion not found.");
    const answered = input.state === "open" ? { answeredAt: null } : input.state === "answered" ? { answeredAt: { not: null } } : {};
    const [questions, promotions] = await Promise.all([
      prisma.commentQuestion.findMany({
        where: { workspaceId: input.workspaceId, discussionId: input.discussionId, ...answered },
        orderBy: [{ createdAt: "asc" }, { id: "asc" }],
        take: LIST_LIMIT,
        select: { ...questionSelect, comment: { select: { body: true, author: { select: { name: true, username: true } } } } },
      }),
      prisma.decision.findMany({
        where: { workspaceId: input.workspaceId, sourceDiscussionId: input.discussionId, sourceCommentId: { not: null }, deletedAt: null },
        orderBy: [{ createdAt: "asc" }, { id: "asc" }],
        take: LIST_LIMIT,
        select: { id: true, question: true, status: true, sourceCommentId: true },
      }),
    ]);
    const viewer = { role, userId, discussionAuthorId: discussion.authorId };
    return {
      questions: questions.map(({ comment, ...row }) => ({
        ...publicQuestion(row, viewer),
        excerpt: questionExcerpt(comment.body),
        askerLabel: actorLabel(comment.author),
      })),
      promotions: promotions.map((decision) => ({ commentId: decision.sourceCommentId as string, decisionId: decision.id, question: decision.question, status: decision.status })),
    };
  },

  // FR-8: open questions in a workspace. A deleted comment takes its question.
  async openCount(userId: string, input: OpenQuestionCountInput) {
    await requireMember(input.workspaceId, userId);
    const count = await prisma.commentQuestion.count({ where: { workspaceId: input.workspaceId, answeredAt: null } });
    return { count };
  },
};
